/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The cells a reader keeps of a record Slice's index for the record's revision
 * (#1039, #1732). A cell read once is kept under its searches' text, so a cell
 * asked again at the same revision reads nothing, and those not yet held are
 * read together in one request — a cell asked twice in it, as two of a Plan's
 * group rows over the same events ask theirs (#1716), searched once. A new
 * revision lets them all go, and a read
 * lets go of every cell its place no longer asks for. A builder's shading
 * reads its summaries' cells through it, and a horizon its totals'.
 *
 * Its reads go by the one rule every reader of a record Slice's cells asks by
 * (`asked-batches.ts`, #1808). A change of period, or a horizon's years moving,
 * names a place's cells anew before their searches are answered: while they
 * are counted, every read of the place's cells on its way is asked again as it
 * was, so none is given up meanwhile. Once they are, the cells no read holds
 * are asked in one request more, in the very pass the reads wanted no more are
 * let go, so the rows a new read shares with one on its way are read through
 * it and e3 is asked for the rest alone.
 *
 * @packageDocumentation
 */

import { ArrayType, StringType, equalFor, none, printFor, some, type ValueTypeOf, type option } from "@elaraai/east";
import { SeekQueryType } from "@elaraai/east-ui";
import type { RecordSliceBindType, RecordSliceCell, RecordSliceEntry } from "@elaraai/east-ui/internal";
import { recordSliceBatchesAsked } from "./asked-batches.js";
import { recordSliceCellEntries, recordSliceCellRuns, recordSliceRevision } from "./record.js";

const printQueries = printFor(ArrayType(SeekQueryType));
const stringEqual = equalFor(StringType);

/** A cell's text: its index's name and its searches, as East prints them. */
function cellText(index: string, cell: RecordSliceCell): string {
    return `${index}\u0000${printQueries([...cell.queries])}`;
}

/**
 * What a reader keeps for one place, at a revision: each cell's entries by its
 * text, and the reads of its cells on their way (#1808) — each a batch of
 * cells, asked again as it was until it lands or no read wants a cell of it.
 */
interface PlaceKept {
    readonly revision: string;
    readonly index: string;
    readonly cells: Map<string, RecordSliceEntry[]>;
    readonly asked: RecordSliceCell[][];
}

/**
 * The cells a reader holds, by the place it reads them for — a kind's slot and
 * index, a horizon's tile: each one's entries by its text, at a revision, and
 * its reads of them on their way.
 */
export class RecordSliceKeptCells {
    private readonly kept = new Map<string, PlaceKept>();

    /**
     * Some cells' entries, at the record's revision now: those not held read
     * in one request, and every cell the place no longer asks for let go.
     * While the cells not held are still counted, every read of the place's
     * cells on its way is asked again as it was, so none is given up before
     * the read in its place is asked (#1808). A tracked read, as the slice's
     * reads are.
     *
     * @param at - The place the cells are read for
     * @param slice - The record Slice
     * @param index - The index the cells are of
     * @param cells - The cells
     * @returns Each cell's entries, in order; none while the revision, their searches or a read is in flight
     * @throws {Error} As `recordSliceCellEntries` does
     */
    entries(at: string, slice: Pick<ValueTypeOf<RecordSliceBindType>, "key" | "config">, index: string, cells: readonly RecordSliceCell[]): option<RecordSliceEntry[][]> {
        const revision = recordSliceRevision(slice);
        if (revision.type !== "some") return none;
        let kept = this.kept.get(at);
        // A new revision — or another index under the same place, as a filter moving a horizon's totals chooses — lets
        // every cell and read on its way go: those belong to the earlier revision or index.
        if (kept === undefined || !stringEqual(kept.revision, revision.value) || !stringEqual(kept.index, index)) {
            kept = { revision: revision.value, index, cells: new Map(), asked: [] };
            this.kept.set(at, kept);
        }
        const held = kept.cells;
        const texts = cells.map((cell) => cellText(index, cell));
        // Each cell not held, once: one asked twice is the same searches.
        const missing = cells.filter((_cell, i) => !held.has(texts[i]!) && texts.indexOf(texts[i]!) === i);
        // Counted, their searches answered, what this read wants is known. Until they are, every read on its way is asked
        // again as it was: unread, its request would be given up before the read in its place could take its rows from it.
        const counted = missing.length === 0 || recordSliceCellRuns(slice, index, missing).type === "some";
        const textOf = (cell: RecordSliceCell) => cellText(index, cell);
        const complete = recordSliceBatchesAsked(missing, textOf, (cell) => held.has(textOf(cell)), kept.asked, (batch) => {
            const read = recordSliceCellEntries(slice, index, batch);
            if (read.type !== "some") return false;
            for (const cell of batch) held.set(textOf(cell), read.value.get(cell.id) ?? []);
            return true;
        }, counted);
        const wanted = new Set(texts);
        for (const text of [...held.keys()]) if (!wanted.has(text)) held.delete(text);
        return complete ? some(texts.map((text) => held.get(text)!)) : none;
    }

    /**
     * Ask again every read of cells on its way under `prefix`, at the record's
     * revision now, without starting any new read (#1808): what a reader calls
     * while the read deciding whether it still wants those cells — a range's
     * count, the rows in view — is itself in flight, so none of them is given
     * up before the read in its place can take its rows from it.
     *
     * @param prefix - What the places' names begin with (a kind's slot and `\u0000`)
     * @param slice - The record Slice
     */
    keep(prefix: string, slice: Pick<ValueTypeOf<RecordSliceBindType>, "key" | "config">): void {
        const revision = recordSliceRevision(slice);
        if (revision.type !== "some") return;
        for (const [at, kept] of [...this.kept]) {
            if (!at.startsWith(prefix)) continue;
            if (!stringEqual(kept.revision, revision.value)) {
                this.kept.delete(at);
                continue;
            }
            if (kept.asked.length === 0) continue;
            const held = kept.cells;
            const textOf = (cell: RecordSliceCell) => cellText(kept.index, cell);
            recordSliceBatchesAsked([], textOf, (cell) => held.has(textOf(cell)), kept.asked, (batch) => {
                const read = recordSliceCellEntries(slice, kept.index, batch);
                if (read.type !== "some") return false;
                for (const cell of batch) held.set(textOf(cell), read.value.get(cell.id) ?? []);
                return true;
            }, false);
        }
    }

    /**
     * Let go of the reads on their way under `prefix` — every place but
     * `except`, when given — while keeping any cells already landed (#1808):
     * what a reader calls once it knows it no longer reads from those places,
     * so a later {@link RecordSliceKeptCells.keep} never asks an abandoned read
     * again.
     *
     * @param prefix - What the places' names begin with
     * @param except - A place whose reads on their way stay
     */
    forget(prefix: string, except?: string): void {
        for (const [at, kept] of this.kept) {
            if (!at.startsWith(prefix) || (except !== undefined && stringEqual(at, except))) continue;
            kept.asked.length = 0;
        }
    }

    /**
     * Drop cached places matching `drop`, freeing entries for evicted periods or keys.
     *
     * @param drop - Predicate receiving each cached place key (`at`)
     */
    prune(drop: (at: string) => boolean): void {
        for (const at of [...this.kept.keys()]) if (drop(at)) this.kept.delete(at);
    }
}
