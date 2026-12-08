/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Optimise in the Sheet (#1409, #1418, east-workspace#1622; `Optimise Spec.md`
 * §5.1, §9.5, R25): the run's request — the run's number and the rail's
 * narrowing, and over one entry's rows the entry's key; no row: the function
 * reads the rows the sheet saves to, its unsaved edits laid over them — and
 * its answer, a patch of the rows the sheet's Save reaches, landed on the rows
 * the sheet holds as one edit: each key the patch touches recorded as one step
 * of the session (`session.record`, origin `optimise`), each row answered
 * lifted into its draft and projected to the wire row the source would show
 * for it (`editing.project`), and the operations the landing draws per cell —
 * a blank given a value an add, a value changed a change, a value cleared a
 * remove — kept until Apply. A row the answer changes that the sheet does not
 * hold is read by its key first (rule 8); one whose own edit is still
 * incomplete — a field missing, text that could not be read — refuses the
 * answer whole, naming the row (rule 11): the function read it as saved. An
 * answer is an edit like any other (east-workspace#1709, ruling 14): where
 * the app builds a row's key from the row (`rowKey`), a row whose key it changes
 * moves under the key its row builds, with what the runs left on it, and one
 * that would stand under another row's key, or whose key fails as it is built,
 * refuses the answer whole, in the words the footer says a refused key in.
 *
 * @packageDocumentation
 */

import {
    DictType, NullType, StringType, decodeBeast2For, encodeBeast2For, equalFor, fromEastTypeValue, none, printFor, some, variant,
    type EastType, type ValueTypeOf, type option,
} from "@elaraai/east";
import {
    Sheet, SheetOptimiseRequestTypeFor, SheetOptimiseResultTypeFor, type SheetEntryOptimiseRequestType, type SheetOptimiseBindingType,
    type SheetOptimiseRequestType,
} from "@elaraai/e3-ui/internal";
import { optimiseMessages } from "@elaraai/east-ui-components";
import { diffOptimisePatch, optimiseIdOf, recordOptimiseRun, type OptimiseFollow, type OptimiseLanded, type OptimiseRecorder } from "../shared/func/optimise-diff.js";
import type { OptimiseSlice } from "../shared/func/optimise-slice.js";
import type { OptimiseMissing, OptimiseRefused } from "../shared/func/use-optimise.js";
import { SheetRefused } from "./creation.js";
import { liftDraft } from "./draft-values.js";
import { NULL_CELL, cellIsBlank, countNoun, lineId, parseLineId } from "./model.js";
import type { SheetNotice } from "./sheet-types.js";
import type { EntryUpdate, EntryVersion, Origin, Placement } from "./transactions.js";
import type { SheetCellValue, SheetNounValue, SheetRootValue, SheetRowValue } from "./values.js";
import { noticeText, type SheetWords } from "./words.js";
import { entryExternalLockForSheet, externalLockForSheetId, rowLockReason } from "./lock.js";

/** A sheet's optimiser as its payload carries it: the function's binding, the record, the rows' type and the entry's key. */
export type SheetOptimiseBound = ValueTypeOf<SheetOptimiseBindingType>;

/**
 * The run's request, as the form the sheet's optimiser takes types it: the run's number and the rail's narrowing — and,
 * over one entry's rows, the entry's key.
 */
export type SheetOptimiseRequest = ValueTypeOf<SheetOptimiseRequestType> | ValueTypeOf<SheetEntryOptimiseRequestType<EastType>>;

/** The run's answer: the patch of the rows the sheet's Save reaches. */
export interface SheetOptimiseResult {
    readonly rows: unknown;
}

/** What a run did to one cell (R25): a blank given a value, a value changed, or a value cleared. */
export type SheetCellOp = "add" | "chg" | "del";

/** What a run left on one row — an entry's own cells, a band's, or a line's — until Apply, and the run that did it. */
export interface SheetRowOps {
    /** The row's own operation: a row the run added, or one it changed. */
    readonly op: "add" | "chg";
    /** Each cell the run changed, by column key. */
    readonly cells: ReadonlyMap<string, SheetCellOp>;
    /** Each changed cell as it stood before the run, by column key: the provenance's `Was …`. */
    readonly previous: ReadonlyMap<string, SheetCellValue>;
    /** The run's number, formatted: the provenance's `run #n`. */
    readonly run: string;
}

/** A row's marks as its row draws them. */
export type SheetRowMarks = SheetRowOps;

/**
 * What the runs left on the sheet's rows (R17): each row's operations by its
 * id — an entry's or a band's under the entry's id, a line's under
 * `lineId(group, key)` — a later run's over an earlier's on the same row. Each
 * is kept under the key its entry stands under now: an entry a run's step, or
 * a gesture since, its Undo or its Redo, moved under the key its row builds
 * takes them with it, its lines' with it (east-workspace#1709, rulings 14 and
 * 16; {@link sheetMarksUnder}).
 */
export interface SheetOptimised {
    readonly rows: ReadonlyMap<string, SheetRowOps>;
}

/** The kind the diff names the sheet's rows by: one record, every row. */
const ROWS = "rows";

/**
 * What the runs left on the sheet's rows, each under the key its entry stands under now (ruling 16 of
 * east-workspace#1709): an entry moved under another key since takes its own marks and its lines' with it; one that
 * stands under no key of its own — removed, another come to stand under its key — takes none there.
 *
 * @param marks - What the runs left, each under the key its entry stood under
 * @param follow - Where each entry stands now
 * @returns The marks, each under the key its entry stands under now
 */
export function sheetMarksUnder(marks: SheetOptimised, follow: OptimiseFollow): SheetOptimised {
    const rows = new Map<string, SheetRowOps>();
    for (const [id, ops] of marks.rows) {
        const line = parseLineId(id);
        const at = follow(ROWS, line === undefined ? id : line.groupId);
        if (at !== undefined) rows.set(line === undefined ? at : lineId(at, line.key), ops);
    }
    return { rows };
}

/** The sheet's optimiser's types: the request and the result over the rows its Save reaches, and the entry's key. */
export interface SheetOptimiseTypes {
    readonly request: EastType;
    readonly result: EastType;
    /** The rows the Save reaches, `Dict<K, R>`: what the answer's patch is read by. */
    readonly rows: DictType<EastType, EastType>;
    /**
     * Over one entry's rows, the entry's key, which a request carries, and the key as East prints it — what names the
     * run's scope, so a run out stops as the entry does; `undefined` over the record's own entries.
     */
    readonly entry: { readonly key: ValueTypeOf<EastType>; readonly printed: string } | undefined;
}

const sameCell = equalFor(Sheet.Types.Cell);
const sameId = equalFor(StringType);
const decodeWire = decodeBeast2For(Sheet.Types.Row);

/** A sheet with no optimiser: nothing is asked, and nothing answered. */
const NO_OPTIMISER: SheetOptimiseTypes = { request: NullType, result: NullType, rows: DictType(StringType, NullType), entry: undefined };

/**
 * The request and result types over the rows the sheet's Save reaches: what
 * the bound optimiser is called with, as the tag held it to — the request
 * with `entry` over one entry's rows.
 *
 * @param bound - The sheet's optimiser, as its payload carries it; `undefined` for a sheet with none
 * @returns The types, and the entry's key
 */
export function sheetOptimiseTypes(bound: SheetOptimiseBound | undefined): SheetOptimiseTypes {
    if (bound === undefined) return NO_OPTIMISER;
    const rows = fromEastTypeValue(bound.rows) as DictType<EastType, EastType>;
    const result = SheetOptimiseResultTypeFor(rows);
    if (bound.entry.type !== "some") return { request: SheetOptimiseRequestTypeFor(), result, rows, entry: undefined };
    const entryType = fromEastTypeValue(bound.entry.value.type) as EastType;
    const key = decodeBeast2For(entryType)(bound.entry.value.key);
    return { request: SheetOptimiseRequestTypeFor({ entry: entryType }), result, rows, entry: { key, printed: printFor(entryType)(key) } };
}

/**
 * The run's scope, as the eye, the footer line and the banner name it (§10):
 * the tab's rows counted in the sheet's own words — `8 work orders`, a
 * grouped sheet's `3 plans`.
 *
 * @param n - How many rows the tab holds
 * @param noun - A grouped sheet's word for a group; `undefined` on a flat sheet
 * @param rowsNoun - What the rail counts a flat sheet's rows in — `work orders`, else `rows`
 * @param words - The sheet's words
 * @returns The scope's label
 */
export function sheetOptimisePeriod(n: number, noun: SheetNounValue | undefined, rowsNoun: string, words: SheetWords): string {
    return noun !== undefined ? countNoun(n, noun, words) : words.m.countNoun({ n, count: words.number(n), noun: rowsNoun, nouns: rowsNoun });
}

/**
 * The run's request (R1, R25, O3; east-workspace#1622, rule 1): the run's
 * number and the rail's narrowing — and, over one entry's rows, the entry's
 * key. No row: the function reads the rows the sheet saves to, the sheet's
 * unsaved edits laid over them.
 *
 * @param types - The optimiser's types: the entry's key, over one entry's rows
 * @param slice - Each rail source's narrowing now
 * @param run - The run's number
 * @returns The request
 */
export function sheetOptimiseRequest(types: Pick<SheetOptimiseTypes, "entry">, slice: OptimiseSlice, run: number): SheetOptimiseRequest {
    return types.entry === undefined ? { run: BigInt(run), slice } : { run: BigInt(run), slice, entry: types.entry.key };
}

/** What a landing is made over. */
export interface SheetLanding {
    /** The sheet's editing declaration: its row projection and composite external-source metadata. */
    readonly editing: Pick<SheetRootValue["editing"], "project"> & Partial<Pick<SheetRootValue["editing"], "sourceId" | "keyType" | "externalSources">>;
    readonly types: SheetOptimiseTypes;
    /** The entries' draft type. */
    readonly draftType: EastType;
    /** Whether the source is keyed: a new row takes its key's place; else it lands at the end. */
    readonly keyed: boolean;
    readonly result: SheetOptimiseResult;
    /** The step's label — `Elara run #7`. */
    readonly label: string;
    /** The run's number, formatted, for the provenance. */
    readonly runText: string;
    /** An entry's version as it stands: the session's, else the source's — absent for a row the sheet does not hold. */
    readonly versionOf: (id: string) => EntryVersion;
    /**
     * A row as the sheet holds it, for the answer to land on: its draft where it has one, whole; `none` for a key no
     * row stands under — the record holds none, or the drafts removed it; `undefined` for one the sheet does not hold,
     * or is still reading by its key.
     */
    readonly held: (id: string) => option<unknown> | undefined;
    /** Whether the sheet's edit of a row is still incomplete — a field missing, text that could not be read. */
    readonly incomplete: (id: string) => boolean;
    /** A row as a refusal names it: its row's words, else its key. */
    readonly nameOf: (id: string) => string;
    /**
     * Records the versions as one transaction of the session; answers whether it did. Where the app builds a row's key
     * from the row, each stands under the key its row builds (east-workspace#1709, ruling 14), and versions a row's key
     * refuses throw {@link SheetRefused}, as a gesture's do (`SheetEditingResult.recordVersions`).
     */
    readonly record: (updates: readonly EntryUpdate[], origin: Origin, label: string) => boolean;
    /** The key an entry stands under since the versions were recorded (`SheetEditingResult.under`). */
    readonly under: (id: string) => string;
    /** The sheet's words: what a refusal of a row's key is said in, as the footer says it of a gesture. */
    readonly words: SheetWords;
    /** What earlier runs left on the rows, still the session's drafts. */
    readonly before?: SheetOptimised | undefined;
}

/**
 * The cells a row's wire changed between two versions, and each as it stood.
 *
 * @param before - The row's cells before the run; `undefined` for a row it added
 * @param after - Its cells after
 * @returns Each changed cell's operation and its former value
 */
function cellOps(before: ReadonlyMap<string, SheetCellValue> | undefined, after: ReadonlyMap<string, SheetCellValue>): Pick<SheetRowOps, "cells" | "previous"> {
    const cells = new Map<string, SheetCellOp>();
    const previous = new Map<string, SheetCellValue>();
    for (const key of new Set([...(before?.keys() ?? []), ...after.keys()])) {
        const was = before?.get(key) ?? NULL_CELL;
        const now = after.get(key) ?? NULL_CELL;
        if (sameCell(was, now)) continue;
        cells.set(key, cellIsBlank(was) ? "add" : cellIsBlank(now) ? "del" : "chg");
        previous.set(key, was);
    }
    return { cells, previous };
}

/**
 * What a run left on one entry's rows: its own cells — a row's, a band's —
 * and each of its lines' by the line's id, a new line's every cell an add.
 *
 * @param marks - Where the rows' marks are kept
 * @param before - The entry's wire row before the run; `undefined` for one it added
 * @param after - Its wire row after
 * @param run - The run's number, formatted
 */
function markRows(marks: Map<string, SheetRowOps>, before: SheetRowValue | undefined, after: SheetRowValue, run: string): void {
    const own = cellOps(before?.cells, after.cells);
    if (own.cells.size > 0 || before === undefined) marks.set(after.id, { op: before === undefined ? "add" : "chg", ...own, run });
    for (const line of after.lines) {
        const was = before?.lines.find((l) => l.key === line.key);
        const ops = cellOps(was?.cells, line.cells);
        if (ops.cells.size > 0 || was === undefined) marks.set(lineId(after.id, line.key), { op: was === undefined ? "add" : "chg", ...ops, run });
    }
}

/**
 * The result landed (R7, R8, R10, R25, §12; east-workspace#1622, rules 7, 8,
 * 10, 11): the answer's patch landed key by key on the rows the sheet holds,
 * and recorded as one step of the session, origin `optimise` — each row
 * answered lifted into its draft, its wire row the source's projection of it;
 * a row the answer deletes, removed; a new row placed at its key's place on a
 * keyed source, else at the end. An answer that changes nothing records
 * nothing and leaves what earlier runs left as it is (R10); one that changes
 * rows lays its marks over theirs. One that changes a row whose own edit is
 * still incomplete is refused whole, naming the row; one that touches a row
 * the sheet does not hold names it, to be read by its key. A row the answer
 * moves under the key its row builds takes what the runs left on it there, its
 * lines' with it; one a row's key refuses records nothing, saying why.
 *
 * @param args - What the landing is made over
 * @returns What the run counted, and what the runs have left on the rows — unchanged by a run that changed nothing;
 *   the rows to read first; a refusal, naming the row or the key refused; `undefined` for an answer that does not fit
 *   the rows the sheet holds, or one the session would not take
 */
export function landSheetOptimise(args: SheetLanding,
): OptimiseLanded<SheetOptimised> | OptimiseMissing | OptimiseRefused | undefined {
    const { editing, types, draftType, keyed, result, label, runText, versionOf, held, incomplete, nameOf, record, under, words, before: earlier } = args;
    const rowType = types.rows.value as EastType;
    const diff = diffOptimisePatch<unknown, unknown>(ROWS, types.rows, optimiseIdOf(types.rows.key as EastType), result.rows, held, incomplete);
    if (diff === undefined || "missing" in diff) return diff;
    if ("incomplete" in diff) return { refused: optimiseMessages.refusedIncomplete({ row: nameOf(diff.incomplete[0]!.id) }) };
    const encodeEntry = encodeBeast2For(rowType) as (entry: unknown) => Uint8Array;
    const project = (row: unknown, id: string): SheetRowValue => decodeWire(editing.project(encodeEntry(row), id)) as SheetRowValue;
    // A new row's place: its key's on a keyed source, else after every row the sheet holds.
    const place: Placement = keyed ? some(variant("keyOrder", null)) : some(variant("ordered", variant("end", null)));
    const updates: EntryUpdate[] = [];
    // Each row the answer leaves, as it drew before the run and as the answer leaves it: what the run marks on it.
    const answered: { readonly id: string; readonly row: unknown; readonly before: SheetRowValue | undefined; readonly wire: SheetRowValue }[] = [];
    const isExternalLocked = (id: string): string | undefined => (
        editing.sourceId !== undefined && editing.keyType !== undefined && editing.externalSources !== undefined
            ? (entryExternalLockForSheet(editing as SheetRootValue["editing"]) ?? externalLockForSheetId(editing as SheetRootValue["editing"], id))
            : undefined
    );
    for (const op of diff.ops.values()) {
        const { id } = op;
        const before = versionOf(id);
        if (op.op === "del") {
            if (isExternalLocked(id) !== undefined || rowLockReason(before.wire) !== undefined) {
                return { refused: optimiseMessages.refusedLocked({ row: nameOf(id) }) };
            }
            updates.push({ id, before, after: { draft: undefined, wire: undefined, place: none } });
            continue;
        }
        if (isExternalLocked(id) !== undefined || rowLockReason(before.wire) !== undefined) {
            return { refused: optimiseMessages.refusedLocked({ row: nameOf(id) }) };
        }
        const wire = project(op.row, id);
        const after: EntryVersion = { draft: liftDraft(draftType, op.row), wire, place: op.op === "add" ? place : before.place };
        updates.push({ id, before, after });
        answered.push({ id, row: op.row, before: op.op === "add" ? undefined : before.wire, wire });
    }
    // A row's key refused (east-workspace#1709, ruling 14): what the run says, in the footer's words for a gesture's.
    let keyRefused: SheetNotice | undefined;
    const recorder: OptimiseRecorder<EntryUpdate> = {
        record: (changes, origin, step) => {
            try {
                return record(changes, origin, step);
            } catch (err) {
                if (!(err instanceof SheetRefused)) throw err;
                keyRefused = err.notice;
                return false;
            }
        },
        refusal: () => (keyRefused === undefined ? undefined : noticeText(keyRefused, words)),
        under: (_kind, id) => under(id),
    };
    return recordOptimiseRun({ changes: updates, counts: diff.counts }, recorder, label, (at) => {
        // What earlier runs left, each row's under the key it stands under now — its lines' with it — and this run's over theirs.
        const rows = new Map<string, SheetRowOps>(earlier === undefined ? [] : sheetMarksUnder(earlier, at).rows);
        for (const { id, row, before, wire } of answered) {
            const now = at(ROWS, id);
            markRows(rows, before, sameId(now, id) ? wire : project(row, now), runText);
        }
        return { rows };
    });
}
