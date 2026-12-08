/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * The paged canvas's vocabulary (#577) — the default window size, the failed-band floor,
 * the decoded source type and the viewport report — shared by the paging
 * driver, the window reader and the chrome.
 *
 * The driver itself is framework-free since #815: `controller/paging.ts` holds
 * the ledger and the residency as plain state, and the canvas controller owns
 * it. (This module held the React hook that sequenced them through four
 * effects that set each other's state.)
 *
 * @packageDocumentation
 */

import type { option } from "@elaraai/east";
import type { PlanBand, PlanRootValue, PlanWireBlock } from "./model.js";
import { elementsIn, type CarriedEntry, type WindowedSourceValue } from "@elaraai/east-ui-components/internal";
import { PLAN_GEOMETRY } from "./geometry.js";

/**
 * The decoded windowed arm — `paged`; `pinned` with its revision and refresh;
 * or `live` with its narrowing too, the rail's `rows` source (#1354) — the
 * derived source at the canvas's blocks (#823). A source the canvas composes
 * over another — a paged `data` with the event kinds' events joined into every
 * window (#1192, #1199, #1541) — names the snapshot of the data its
 * windows read apart from its revision, which moves too when its windows are
 * read again over the same data: new events placed on them, new drafts. A key
 * search's answer indexes the snapshot alone.
 */
export type PlanPagedSourceValue = WindowedSourceValue<PlanRootValue["rows"]> & {
    /** The snapshot of the data its windows read, `none` while it resolves; omitted, its revision is that snapshot. */
    readonly snapshot?: (() => option<string>) | undefined;
    /**
     * A window's blocks as the source draws them NOW, from the entries the window carried (#1599), reading nothing:
     * the canvas's unsaved changes, and what a Save landed, in their entries' place, with whatever the source composes
     * over them. What a window standing in while it is read again is drawn as, so a change made meanwhile is drawn at
     * once. `undefined` where it cannot — and for a source that draws its windows as they were read, which has none.
     */
    readonly redraft?: ((entries: readonly CarriedEntry[]) => readonly PlanWireBlock[] | undefined) | undefined;
    /** What a redraft draws from, as text that moves when it does: a window standing in is drawn again only then. */
    readonly redrafted?: (() => string) | undefined;
    /**
     * The windows the canvas holds of the source, each by its offset, said before it reads them (#1712): its driver's
     * runs, and what stands in beside them. A source that keeps what it made for a window — the canvas's own kept rows
     * (`root/kept.ts`) — keeps those for as long as they are named, however many they are. A source that keeps nothing
     * has none, and one the canvas composes over another says it on.
     */
    readonly retain?: ((offsets: readonly bigint[]) => void) | undefined;
    /**
     * Makes ahead the rows of some entries of a window it holds, under the page's folds now, and keeps them beside the
     * window, handing nothing on (#1847): Expand all opening the windows of lean rows a slice at a time. The entries
     * named first, in their order — then the window's others, in its own — made together, as many as come to about
     * `rows` rows by what its entries made so far came to, one entry at least; none where `rows` is none, which asks
     * only what it holds — the entries whose rows held cut to the folds now among them. No revision moves for it: the
     * window is handed on as it was until the page asks for those entries, or the whole of it. A source that makes no
     * window under the folds has none, and one the canvas composes over another says it on — doing to the rows made
     * what it does to a window's rows (the event kinds' join joins them), so the window's landing finds that work done.
     *
     * @param offset - The window's offset, as the driver reads it
     * @param limit - Its size
     * @param entries - The entries to make first, by their keys, nearest the view first
     * @param rows - About how many rows to make, one entry at least; 0 for none
     * @returns What it holds of the window made under the folds now; `undefined` where it holds no such window, or
     *   cannot make its rows a slice at a time
     */
    readonly ahead?: ((offset: bigint, limit: bigint, entries: readonly string[], rows: number) => PlanMadeAhead | undefined) | undefined;
};

/**
 * What a source holds of a window made under the page's folds now, while Expand all opens it a slice at a time (#1847,
 * {@link PlanPagedSourceValue}'s `ahead`).
 */
export interface PlanMadeAhead {
    /** The entries whose rows it holds made under the folds now — opened, made ahead and not handed on, or whose rows
     *  held cut to them — by their keys. */
    readonly made: ReadonlySet<string>;
    /** How many of the window's entries it has still to make. */
    readonly rest: number;
    /**
     * The rows this call made, in the window's layout — a block for each of the window's, holding those entries' rows
     * alone — as the source draws them (with the event kinds' events joined in, where they are): what the canvas keys
     * ahead of the window's landing. `undefined` where it made none.
     */
    readonly blocks?: readonly PlanWireBlock[] | undefined;
}

/**
 * The windowed arm a source the canvas composes over another rides: that
 * source's own — a pinned source stays pinned, and a live one, the rail's
 * `rows` source, stays live (#1354), so the driver follows its narrowing.
 *
 * @param rows - The root's rows, a windowed arm
 * @returns The arm's name
 */
export function windowedArm(rows: PlanRootValue["rows"]): "paged" | "pinned" | "live" {
    return rows.type === "pinned" || rows.type === "live" ? rows.type : "paged";
}

/** Source elements per window unless the root's `windowEntries` says otherwise (#1714) — the IR's default, as its
 *  editing session reads an entry back from the very window the canvas paged it in (#880). */
export { PLAN_PAGE_SIZE } from "@elaraai/e3-ui/internal";

/** The shortest a failed window's band renders (#811) — its reason and its
 *  Retry must stay legible even in a short last window, or before any window
 *  has taught the ledger its geometry. The geometry table's entry (#817); the
 *  same at every density. */
export const FAILED_BAND_MIN_PX = PLAN_GEOMETRY.default.failedBandMin;

export type { PlanBand, PlanWindowFailure } from "./model.js";

/**
 * Where the viewport is, in the caller's own terms.
 *
 * @remarks
 * `VirtualRows` reports a mounted range in BODY-ITEM indices, and the body is
 * the canvas's business — it interleaves gap bands under a links focus, hides
 * collapsed subtrees, pins rows above the scroll. So the canvas says which ROW
 * (or which band) the viewport is over, and the driver maps that back to a
 * block and a window through the origin map (#823: each paged block pages on
 * its own, so demand follows the block the viewport is in). No layout
 * knowledge crosses the boundary. With it, where the caller can say, the
 * windows the view shows (`shows`): what the footer's loading line and the
 * frame's busy follow (#1398), never a window read ahead of the view. And where
 * the view shows more than one block — rows beside a group at the Plan's top,
 * two blocks over the same windows (#1710) — where it stands in each of the
 * others (`beside`), whose demand follows it too.
 */
export type PlanViewport = PlanViewportAt & {
    /** The windows the view shows — each row's, a run's nearest its rows; absent, the driver takes any window in flight as the view's. */
    shows?: readonly number[] | undefined;
    /** Where the view stands in each other block it shows (#1710): the block the report itself names, under its center, is the focus. */
    beside?: readonly PlanViewportAt[] | undefined;
    /**
     * How tall the rows the view mounts are, in pixels (#1710): each block's demand reaches half that each way from
     * where the view stands in it, so a screen of windows a row or a few each — a series drawing an entry a row, paged
     * an entry a window — is all read. Absent, a block's demand keeps the reach it had: `behind` and `ahead` windows alone.
     */
    viewPx?: number | undefined;
    /**
     * The row at the top of the screen, by its key (#1847): where Expand all opening the windows of lean rows fills the
     * view from — the entries of the rows on screen, down from it, until they fill it and the overscan the frame mounts.
     * Absent, the windows the view shows are opened whole.
     */
    top?: string | undefined;
};

/** Where the view stands in one block: a row, a place in one of its bands, or a failed window. */
export type PlanViewportAt =
    | { kind: "row"; key: string }
    | {
        kind: "band";
        /** The block whose band it is (#823). */
        block: number;
        /** Optional tree lane key (`Plan.series.tree`) for mid-tree bands. */
        lane?: string | undefined;
        at: "head" | "tail";
        /** Pixels from the band's own top to the viewport center, when the
         *  caller knows them (`VirtualRows`' center report) — or, in a block
         *  beside the center's, to the band's edge nearest the center. Without
         *  them the driver can only name the window adjacent to the run — a far
         *  scrollbar drag then walks the gap instead of rebasing (#612). */
        px?: number | undefined;
    }
    /** A failed window's band — it names its own block and window (#811). */
    | { kind: "window"; block: number; lane?: string | undefined; w: number };

/** Elements the band covers, for its caption. */
export function bandElements(band: PlanBand): number {
    return Math.max(0, band.to - band.from + 1);
}

/** Re-exported so the renderer can size a band's own slot. */
export { elementsIn };
