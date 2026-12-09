/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The drafts an author's callbacks read a sheet's rows over (#1599): each row
 * as its person sees it — the rule a gesture begins by (east-ui-components'
 * `EditSession.startOf`), asked for the rows around the one a callback is for.
 *
 * A sheet's callbacks — a column's fill, its options, a custom parse, a link's
 * checks, the rows' readiness — read rows the grid shows, each over its
 * entry's draft: a field no column shows reaches them only so. e3-ui's bridge
 * takes a row's draft from the drafts it is handed, and reads the source for a
 * row they leave out — at the revision the source reads at now. While the rows
 * are read again, after a Save or another session's write, the grid shows them
 * as they were read and that read is on its way: a callback then saw the rows
 * around its own with every such field missing, so a check misfired and a fill
 * proposed nothing until the pages landed.
 *
 * So the sheet hands the bridge each shown row's draft itself: the session's;
 * else what a Save landed of it, while the rows have still to read that Save
 * (both the layer's); else the entry its window was read with (east-ui's
 * `CarriedWindowType`, by the row's id and its place in the source), lifted. A
 * row whose window carries no entry — a sheet over rows held whole, one that
 * writes nothing, a row not yet saved — is left to the bridge's own read, as
 * it was.
 *
 * @packageDocumentation
 */

import { decodeBeast2For, encodeBeast2For, fromEastTypeValue, type EastType, type ValueTypeOf } from "@elaraai/east";
import type { SheetEditingType } from "@elaraai/e3-ui/internal";
import { liftDraft } from "./draft-values.js";
import type { RowSegment } from "./model.js";
import type { SheetRowValue } from "./values.js";

type Editing = ValueTypeOf<typeof SheetEditingType>;

/**
 * The entry-to-draft codec and its per-entry-bytes memo, shared across window
 * updates for one sheet editing declaration (east-workspace#1946): when new
 * pages or lens segments land, entries already lifted keep their cached draft
 * bytes instead of decoding and re-encoding afresh.
 */
export interface DraftCodec {
    readonly draftType: EastType;
    readonly encodeDraft: (value: unknown) => Uint8Array;
    readonly decodeEntry: (bytes: Uint8Array) => unknown;
    /** Lifted draft bytes keyed by immutable carried entry bytes (auto-GC'd when evicted). */
    readonly lifted: WeakMap<Uint8Array, Uint8Array>;
    /** Single-entry draft map keyed by lifted draft bytes. */
    readonly alone: WeakMap<Uint8Array, Map<string, Uint8Array>>;
}

/**
 * Builds the reusable codec and memo for an editing declaration.
 *
 * @param editing - The sheet's editing declaration: its entry and draft types
 * @returns The reusable codec and per-entry memo
 */
export function createDraftCodec(editing: Editing): DraftCodec {
    return {
        draftType: fromEastTypeValue(editing.draftType),
        encodeDraft: encodeBeast2For(editing.draftType) as (value: unknown) => Uint8Array,
        decodeEntry: decodeBeast2For(editing.entryType),
        lifted: new WeakMap<Uint8Array, Uint8Array>(),
        alone: new WeakMap<Uint8Array, Map<string, Uint8Array>>(),
    };
}

/** The drafts a sheet's callbacks read its rows over (see the module docs). */
export interface ShownDrafts {
    /**
     * The raw immutable entry bytes carried by the window at `(id, at)`, with
     * no decoding or lifting (east-workspace#1946): a revision token for
     * per-row caches.
     *
     * @param id - The row's id
     * @param at - Its place in the source
     * @returns The carried entry bytes, or `undefined` where none are carried
     */
    readonly rawEntry: (id: string, at: number) => Uint8Array | undefined;
    /**
     * The draft the entry a row was read with lifts to, encoded — made once an entry, however often it is asked for.
     *
     * @param id - The row's id
     * @param at - Its place in the source
     * @returns Its entry's draft; `undefined` for a row whose window carries no entry of it
     */
    readonly base: (id: string, at: number) => Uint8Array | undefined;
    /**
     * One entry's draft bytes as the grid shows it: the layer's draft where it
     * holds one, else the entry its window carried lifted once.
     *
     * @param id - The entry's id
     * @param at - Its place in the source
     * @param layer - Each drafted entry's draft, and each one a Save landed that the rows have still to read
     * @returns The entry's encoded draft bytes, or `undefined` where none are carried or drafted
     */
    readonly entryDraft: (id: string, at: number, layer: ReadonlyMap<string, Uint8Array>) => Uint8Array | undefined;
    /**
     * The drafts a callback over the rows reads them over: the layer's, and for each row it holds none of, the row's
     * own. The same map while the rows, their runs and the layer are the same ones.
     *
     * @param rows - The rows the sheet lays out, the layer applied
     * @param segments - Their contiguous runs: a row's place in the source is its run's, and its place in the run
     * @param layer - Each drafted entry's draft, and each one a Save landed that the rows have still to read
     * @returns Each row's draft, by its id, where it has one
     */
    readonly over: (rows: readonly SheetRowValue[], segments: readonly RowSegment[], layer: ReadonlyMap<string, Uint8Array>) => Map<string, Uint8Array>;
    /**
     * The drafts for a single contiguous segment of rows alone (east-workspace#1946),
     * avoiding lifting or copying entries from unrelated segments.
     *
     * @param rows - The rows the sheet lays out, the layer applied
     * @param segment - The contiguous segment to cover
     * @param end - The exclusive end index in `rows` for `segment`
     * @param layer - Each drafted entry's draft, and each one a Save landed that the rows have still to read
     * @returns Each row in `segment`'s draft, by its id, where it has one
     */
    readonly overSegment: (rows: readonly SheetRowValue[], segment: RowSegment, end: number, layer: ReadonlyMap<string, Uint8Array>) => Map<string, Uint8Array>;
    /**
     * The drafts a check of one row reads it over: the layer's where it holds the row's, else the row's own alone.
     *
     * @param id - The id of the row the check is of — a line's group's, for a line
     * @param at - Its place in the source
     * @param layer - Each drafted entry's draft, and each one a Save landed that the rows have still to read
     * @returns The drafts to hand the check
     */
    readonly of: (id: string, at: number, layer: Map<string, Uint8Array>) => Map<string, Uint8Array>;
}

/**
 * Makes the drafts a sheet's callbacks read its rows over (see the module docs).
 *
 * @param editing - The sheet's editing declaration: its entry and draft types
 * @param entryOf - The stored entry the window standing at a row's place in the source read with it; `undefined` where
 *   the sheet's windows carry none — its rows are held whole, or another query's stand in
 * @param codec - Optional shared codec/memo so lifted entry bytes survive window updates
 * @returns The drafts, by row
 */
export function shownDrafts(editing: Editing, entryOf: ((id: string, at: number) => Uint8Array | undefined) | undefined, codec?: DraftCodec): ShownDrafts {
    const { draftType, encodeDraft, decodeEntry, lifted, alone } = codec ?? createDraftCodec(editing);
    const rawEntry = (id: string, at: number): Uint8Array | undefined => entryOf?.(id, at);
    const base = (id: string, at: number): Uint8Array | undefined => {
        const entry = entryOf?.(id, at);
        if (entry === undefined) return undefined;
        let draft = lifted.get(entry);
        if (draft === undefined) {
            draft = encodeDraft(liftDraft(draftType, decodeEntry(entry)));
            lifted.set(entry, draft);
        }
        return draft;
    };
    const entryDraft = (id: string, at: number, layer: ReadonlyMap<string, Uint8Array>): Uint8Array | undefined => {
        const drafted = layer.get(id);
        return drafted !== undefined ? drafted : base(id, at);
    };
    let last: {
        readonly rows: readonly SheetRowValue[]; readonly segments: readonly RowSegment[];
        readonly layer: ReadonlyMap<string, Uint8Array>; readonly drafts: Map<string, Uint8Array>;
    } | undefined;
    let lastSeg: {
        readonly rows: readonly SheetRowValue[]; readonly segment: RowSegment; readonly end: number;
        readonly layer: ReadonlyMap<string, Uint8Array>; readonly drafts: Map<string, Uint8Array>;
    } | undefined;
    return {
        rawEntry,
        base,
        entryDraft,
        over: (rows, segments, layer) => {
            if (last !== undefined && last.rows === rows && last.segments === segments && last.layer === layer) return last.drafts;
            const drafts = new Map(layer);
            if (entryOf !== undefined) {
                segments.forEach((segment, s) => {
                    // The last run holds every row after its start, as a callback's context does.
                    const end = s === segments.length - 1 ? rows.length : Math.min(segment.end, rows.length);
                    for (let i = segment.start; i < end; i++) {
                        const row = rows[i]!;
                        if (drafts.has(row.id)) continue;
                        const own = base(row.id, segment.position + (i - segment.start));
                        if (own !== undefined) drafts.set(row.id, own);
                    }
                });
            }
            last = { rows, segments, layer, drafts };
            return drafts;
        },
        overSegment: (rows, segment, end, layer) => {
            const limit = Math.min(end, rows.length);
            if (lastSeg !== undefined && lastSeg.rows === rows && lastSeg.segment === segment && lastSeg.end === limit && lastSeg.layer === layer) {
                return lastSeg.drafts;
            }
            const drafts = new Map<string, Uint8Array>();
            for (let i = segment.start; i < limit; i++) {
                const row = rows[i]!;
                const own = entryDraft(row.id, segment.position + (i - segment.start), layer);
                if (own !== undefined) drafts.set(row.id, own);
            }
            lastSeg = { rows, segment, end: limit, layer, drafts };
            return drafts;
        },
        of: (id, at, layer) => {
            if (layer.has(id)) return layer;
            const own = base(id, at);
            if (own === undefined) return layer;
            let one = alone.get(own);
            if (one === undefined) {
                one = new Map([[id, own]]);
                alone.set(own, one);
            }
            return one;
        },
    };
}
