/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The body the grid walks — the rows, bands, sub rows, blanks and proposals in order — and its row space, with what a
 * transition asks of a place in it: the item, the column, the cell and the member at a row and column, and the contexts a
 * provider, a check and a parse are given there — and an action, over a row the sheet no longer draws — and the
 * batches of rows an action column's gate is asked of.
 *
 * @packageDocumentation
 */

import { useCallback, useMemo, useRef } from "react";
import { StringType, encodeBeast2For, equalFor, none, some } from "@elaraai/east";
import { NEW_LINE_KEY, NULL_CELL, blankIdOf, buildBody, buildLensBody, cellWritable, driverKeyOf, isLooseRow, isRowSpace, lineRowsOf, resolveMember as resolveRegisterMember, segmentOf, withProposals, type LineGroup, type RowSegment, type SheetBodyItem, type SheetColumnMeta } from "./model.js";
import { lensBodyItems } from "./lens-layout.js";
import type { CandidateContext } from "./candidates.js";
import type { ParseContext } from "./parse/index.js";
import { useSheetLinks } from "./use-links.js";
import { membershipAt } from "./membership.js";
import { namesMember } from "./Rows.js";
import type { SheetCellValue, SheetContextValue, SheetLinkValue, SheetReadyBatchValue, SheetReadyCheckValue, SheetRegisterMemberValue, SheetRowValue } from "./values.js";
import type { SheetDecode } from "./use-decode.js";
import type { SheetSession } from "./use-session.js";
import { anchorBodyIndex } from "./items.js";
import { rowLockReason } from "./lock.js";

const stringEqual = equalFor(StringType);
const EMPTY_DRAFTS = new Map<string, Uint8Array>();

/**
 * Lays out the body and answers what a row and a column hold (see the module docs).
 *
 * @param sheetDecode - The decoded columns, layout, callbacks, narrowing and row source
 * @param sheetSession - The store, the lens, the paging, the session and the rows
 * @returns The body, the row space and what each place in it holds
 */
export function useSheetBody(sheetDecode: SheetDecode, sheetSession: SheetSession) {
    const {
        allColumns, blanks, columns, driver, driverColumn, group, loose, registers, titleMeta, today, words,
    } = sheetDecode;
    const {
        draftType, editingState, exhausted, foldedOf, lens, lensDrawn, paging, rows, rowsOffset, runLayout, subRowsOpenOf, ui,
    } = sheetSession;
    // What an author's callbacks read the rows over (#1599): each drafted entry's draft and each one a Save landed
    // that the rows have still to read — and, for a row those hold none of, the entry its window was read with (`shown`).
    const { shown } = editingState;
    const drafts = editingState.layerDrafts.drafts as Map<string, Uint8Array>;
    // ── The body ──────────────────────────────────────────────────────────
    // Under the lens, what it laid out over the record, the local layer applied
    // to its rows (#1349); else the rows, the paged arm's bands, and the blanks.
    const lensLayout = lensDrawn ? lens.layout : undefined;
    const bodyBase = useMemo<SheetBodyItem[]>(() => {
        const grouped = group !== undefined ? { foldedOf, subRowsOpen: subRowsOpenOf } : undefined;
        if (lensLayout !== undefined) return buildLensBody(lensBodyItems(lensLayout, rows, runLayout.positions), grouped);
        return buildBody({
            rows, rowsOffset, positions: runLayout.positions, failures: runLayout.failures,
            blanks: group !== undefined ? blanks : blanks + ui.appended, exhausted,
            total: paging.total, head: paging.head, tail: paging.tail, grouped,
        });
    }, [lensLayout, rows, rowsOffset, runLayout, blanks, ui.appended, exhausted, paging.total, paging.head, paging.tail, group, foldedOf, subRowsOpenOf]);
    // The copilot's proposed rows sit under their anchor, outside the row space.
    const body = useMemo<SheetBodyItem[]>(() => {
        const sugg = ui.sugg;
        if (sugg === null || sugg.rows.length === 0) return bodyBase;
        return withProposals(bodyBase, anchorBodyIndex(bodyBase, sugg.anchorId), sugg.rows);
    }, [bodyBase, ui.sugg]);
    // Row space — the body without its runs not read or failed, its sub rows and its proposals.
    const rowSpace = useMemo(() => {
        const bodyIndexOf: number[] = [];
        const rowOf: number[] = new Array<number>(body.length).fill(-1);
        body.forEach((it, i) => {
            if (!isRowSpace(it)) return;
            rowOf[i] = bodyIndexOf.length;
            bodyIndexOf.push(i);
        });
        return { bodyIndexOf, rowOf };
    }, [body]);
    const rowCount = rowSpace.bodyIndexOf.length;
    const colCount = columns.list.length;
    // Under the lens (#1349): the stretches it has not read — or whose read failed — beyond the rows it draws, by the
    // record's rows they stand for: the first of them and the last, and the nearest before its first row and past its
    // last. A key that crosses an end goes into them through the lens's jump, as a paged sheet's goes through its
    // pages' (#860, #1398, CL10) — never stopping at the rows read.
    const lensEnds = useMemo(() => {
        if (!lensDrawn) return undefined;
        const unread = (it: SheetBodyItem | undefined): { from: number; to: number } | undefined => (it?.kind === "band" ? { from: it.band.from, to: it.band.to }
            : it?.kind === "failed" ? { from: it.failure.from, to: it.failure.to } : undefined);
        const firstRow = rowSpace.bodyIndexOf[0] ?? body.length;
        const lastRow = rowSpace.bodyIndexOf[rowSpace.bodyIndexOf.length - 1] ?? -1;
        let first: { from: number; to: number } | undefined;
        let before: { from: number; to: number } | undefined;
        for (let i = 0; i < firstRow; i++) {
            const span = unread(body[i]);
            if (span === undefined) continue;
            first ??= span;
            before = span;
        }
        let after: { from: number; to: number } | undefined;
        let last: { from: number; to: number } | undefined;
        for (let i = body.length - 1; i > lastRow; i--) {
            const span = unread(body[i]);
            if (span === undefined) continue;
            last ??= span;
            after = span;
        }
        return { first, before, after, last };
    }, [lensDrawn, body, rowSpace]);
    // Each body item's place in its group's rail, once per body (#858): a
    // row is handed its own entry, which holds still until the body moves.
    const memberships = useMemo(() => body.map((_it, i) => membershipAt(body, i)), [body]);
    const rowAt = useCallback((r: number): SheetBodyItem | undefined => {
        const bi = rowSpace.bodyIndexOf[r];
        return bi === undefined ? undefined : body[bi];
    }, [rowSpace, body]);
    /** The meta of the cell at a row and column — a band's cell under the column (the title over the first columns), else the column's (#740). */
    const metaAt = useCallback((r: number, c: number): SheetColumnMeta | undefined => {
        const col = columns.list[c];
        if (group === undefined) return col;
        const it = rowAt(r);
        if (it === undefined) return col;
        if (it.kind === "group") return c < group.titleSpan ? titleMeta : col !== undefined ? group.cells.get(col.key) : undefined;
        return col;
    }, [columns, group, titleMeta, rowAt]);
    const cellAt = useCallback((r: number, c: number): SheetCellValue | undefined => {
        const it = rowAt(r);
        const meta = metaAt(r, c);
        if (it === undefined || meta === undefined) return undefined;
        if (it.kind === "real" || it.kind === "group") return it.row.cells.get(meta.key);
        return undefined;
    }, [rowAt, metaAt]);
    // The cells of a row-space row (a line's, a band's; a blank line's are empty), for a date column's level.
    const cellsAt = useCallback((r: number): ReadonlyMap<string, SheetCellValue> => {
        const it = rowAt(r);
        return it !== undefined && (it.kind === "real" || it.kind === "group") ? it.row.cells : new Map();
    }, [rowAt]);
    /** A date column's level for a row (#844). */
    const levelAt = useCallback((r: number, meta: SheetColumnMeta) => (meta.kind === "date" && meta.level !== undefined ? meta.level(cellsAt(r)) : undefined), [cellsAt]);
    /** Why the row at a place is locked — by its own lock, else its group's, a blank line's too; `undefined` where neither is. */
    const rowLockAt = useCallback((r: number): string | undefined => {
        const it = rowAt(r);
        const own = it?.kind === "real" || it?.kind === "group" ? rowLockReason(it.row) : undefined;
        return own ?? (it?.kind === "real" || it?.kind === "blank" ? rowLockReason(it.group?.row) : undefined);
    }, [rowAt]);
    /** Whether the cell at a row and column takes an edit (#1560): the one check every gesture asks, so none misses a lock. */
    const writableAt = useCallback((r: number, c: number): boolean => {
        if (rowLockAt(r) !== undefined) return false;
        const meta = metaAt(r, c);
        return meta !== undefined && cellWritable(meta, cellsAt(r));
    }, [rowLockAt, metaAt, cellsAt]);
    /** The register member a cell holds the key of (#1536) — the one its label shows for, as the cell draws it. */
    const memberAt = useCallback((r: number, c: number): SheetRegisterMemberValue | undefined => {
        const meta = metaAt(r, c);
        const cell = cellAt(r, c);
        if (meta === undefined || !namesMember(meta) || cell?.type !== "String") return undefined;
        const member = resolveRegisterMember(registers, meta.register, cell.value);
        return member !== undefined && stringEqual(member.key, cell.value) ? member : undefined;
    }, [metaAt, cellAt, registers]);
    const rowOf = useCallback((id: string): number | undefined => {
        const bi = anchorBodyIndex(body, id);
        if (bi < 0) return undefined;
        const r = rowSpace.rowOf[bi];
        return r === undefined || r < 0 ? undefined : r;
    }, [body, rowSpace]);
    const idAt = useCallback((r: number): string | undefined => {
        const it = rowAt(r);
        if (it === undefined) return undefined;
        switch (it.kind) {
            case "real": case "group": return it.row.id;
            case "blank": return blankIdOf(it);
            default: return undefined;
        }
    }, [rowAt]);
    /** The row-space index of a group's blank line (#740). */
    const blankLineRowOf = useCallback((groupId: string): number | undefined => {
        const r = rowSpace.bodyIndexOf.findIndex((bi) => { const it = body[bi]; return it !== undefined && it.kind === "blank" && it.group?.row.id === groupId; });
        return r < 0 ? undefined : r;
    }, [rowSpace, body]);

    // ── What a transition may ask ─────────────────────────────────────────
    // A column's options rule (#844) reads the row's wire context; the context builder is declared below, so it is reached through a ref.
    const wireContextForRef = useRef<((r: number) => SheetContextValue) | undefined>(undefined);
    // The loose rows between the groups (#846), in order: what a loose row's candidates rank against.
    const looseRows = useMemo(() => (loose ? rows.filter(isLooseRow) : []), [loose, rows]);
    // A line's candidates rank against ITS GROUP's lines (the row above is the line above); a loose row's, against the loose rows.
    const candidateCtxFor = useCallback((r: number): CandidateContext => {
        const allowed = (meta: SheetColumnMeta): ReadonlySet<string> | undefined => {
            const rule = meta.options;
            const wire = wireContextForRef.current;
            if (rule === undefined || wire === undefined) return undefined;
            try {
                const keys = rule(wire(r));
                return keys === undefined ? undefined : new Set(keys);
            } catch (err) {
                console.error(`[Sheet] options rule failed on column "${meta.key}":`, err);
                return undefined;
            }
        };
        const it = rowAt(r);
        const lg = it !== undefined && (it.kind === "real" || it.kind === "blank") ? it.group : undefined;
        if (lg !== undefined) return { registers, rows: lineRowsOf(lg.row), rowIndex: lg.index, driverColumn, allowed };
        if (it !== undefined && it.kind === "real" && it.loose !== undefined) return { registers, rows: looseRows, rowIndex: it.loose, driverColumn, allowed };
        return { registers, rows, rowIndex: it !== undefined && it.kind === "real" ? it.residentIndex : -1, driverColumn, allowed };
    }, [rowAt, registers, rows, looseRows, driverColumn]);
    /** The wire context over a row — the copilot's, a check's, a custom parse's (§4.4); a line's names its group and its key (#740). */
    const wireContextOf = useCallback((row: SheetRowValue | undefined, residentIndex: number, position: number, rowsNow: SheetRowValue[], lg?: LineGroup): SheetContextValue => {
        const driverKey = driverKeyOf(row, driverColumn);
        // The rows an author sees are the contiguous run around this one: a
        // failed window is never inside them, so `rowsOffset + index` stays
        // each one's position — the bridge reads their entries by it (#853).
        const segments = runLayout.segments;
        const seg = segmentOf(segments, residentIndex);
        const last = seg === segments[segments.length - 1];
        return {
            // Each row in this segment as the grid shows it: never lifts unrelated segments (east-workspace#1946).
            drafts: shown.overSegment(rowsNow, seg, last ? rowsNow.length : seg.end, drafts),
            rowIndex: BigInt(lg !== undefined ? lg.index : residentIndex - seg.start),
            rowId: lg !== undefined ? lg.row.id : row?.id ?? "",
            offset: BigInt(position),
            line: lg !== undefined ? some(lg.key === "" ? NEW_LINE_KEY : lg.key) : none,
            row: row?.cells ?? new Map(allColumns.list.map((c) => [c.key, NULL_CELL])),
            rows: rowsNow.slice(seg.start, last ? undefined : seg.end),
            rowsOffset: BigInt(seg.position),
            partial: !exhausted,
            driver: driverKey !== undefined ? some(driverKey) : none,
            today,
        };
    }, [driverColumn, allColumns, runLayout, exhausted, today, drafts, shown]);
    // The position after the last row — where a blank row or an append lands.
    const lastSegment = runLayout.segments[runLayout.segments.length - 1]!;
    const endPosition = lastSegment.position + (lastSegment.end - lastSegment.start);
    const wireContextFor = useCallback((r: number): SheetContextValue => {
        const it = rowAt(r);
        const row = it !== undefined && (it.kind === "real" || it.kind === "group") ? it.row : undefined;
        const position = it !== undefined && (it.kind === "real" || it.kind === "blank" || it.kind === "group") ? it.position : endPosition;
        const lg = it !== undefined && (it.kind === "real" || it.kind === "blank") ? it.group : undefined;
        return wireContextOf(row, it !== undefined && (it.kind === "real" || it.kind === "group") ? it.residentIndex : rows.length, position, rows, lg);
    }, [rowAt, rows, endPosition, wireContextOf]);
    wireContextForRef.current = wireContextFor;
    // The wire context a row is drawn with — a form case's summary (east-workspace#1955) — one function while the rows
    // move: a row is drawn again by its own cells, never by a window landing beside it (#1398, CL9).
    const wireContextAt = useCallback((r: number): SheetContextValue => wireContextForRef.current!(r), []);
    /**
     * An action row's entry identity and immutable revision token, with zero decoding (east-workspace#1946): the entry
     * wire row (`group.row` for a grouped line), its line index within the entry, and the draft or carried entry bytes.
     */
    const entryTokenOf = useCallback((r: number): { readonly entry: SheetRowValue; readonly line: number; readonly revision: Uint8Array | undefined; readonly drafted: boolean } | undefined => {
        const it = rowAt(r);
        if (it === undefined || it.kind !== "real") return undefined;
        const entry = it.group !== undefined ? it.group.row : it.row;
        const drafted = drafts.get(entry.id);
        const revision = drafted ?? shown.rawEntry(entry.id, it.position);
        return { entry, line: it.group !== undefined ? it.group.index : 0, revision, drafted: drafted !== undefined };
    }, [rowAt, drafts, shown]);
    // An action column's gate is asked of rows a batch at a time (east-workspace#1915, east-workspace#1946):
    // - when `siblings` is `false` (no `blocked`, or a plain grouped sheet whose `blocked` reads its own group alone),
    //   each batch carries ONLY the checked entries and their own drafts — never lifting or shipping whole segments;
    // - when `siblings` is `true` (a flat sheet or loose rows with `blocked`), each contiguous run carries its own
    //   segment's rows and that segment's drafts alone.
    const wireBatchesFor = useCallback((rs: readonly number[], siblings = false): { rs: number[]; batch: SheetReadyBatchValue }[] => {
        if (!siblings) {
            interface EntryPick {
                readonly entry: SheetRowValue;
                readonly position: number;
                readonly own: Uint8Array | undefined;
                readonly rs: number[];
                readonly checks: { readonly line: ReturnType<typeof some<bigint>> | typeof none; readonly driver: ReturnType<typeof some<string>> | typeof none }[];
            }
            const byResident = new Map<number, EntryPick>();
            for (const r of rs) {
                const it = rowAt(r);
                if (it === undefined || it.kind !== "real") continue;
                let pick = byResident.get(it.residentIndex);
                if (pick === undefined) {
                    const entry = it.group !== undefined ? it.group.row : it.row;
                    pick = { entry, position: it.position, own: shown.entryDraft(entry.id, it.position, drafts), rs: [], checks: [] };
                    byResident.set(it.residentIndex, pick);
                }
                const driverKey = driverKeyOf(it.row, driverColumn);
                pick.rs.push(r);
                pick.checks.push({
                    line: it.group !== undefined ? some(BigInt(it.group.index)) : none,
                    driver: driverKey !== undefined ? some(driverKey) : none,
                });
            }
            if (byResident.size === 0) return [];
            const out: { rs: number[]; batch: SheetReadyBatchValue }[] = [];
            // Entries with carried or drafted bytes never call `rowById(id, offset)`: pack them all into one batch.
            const carriedRows: SheetRowValue[] = [];
            const carriedDrafts = new Map<string, Uint8Array>();
            const carriedRs: number[] = [];
            const carriedChecks: SheetReadyCheckValue[] = [];
            // Undrafted inline entries read base through `rowById(id, rowsOffset + index)`: pack contiguous position runs.
            const inline: EntryPick[] = [];
            for (const pick of byResident.values()) {
                if (pick.own !== undefined) {
                    const idx = BigInt(carriedRows.length);
                    carriedRows.push(pick.entry);
                    carriedDrafts.set(pick.entry.id, pick.own);
                    for (let i = 0; i < pick.rs.length; i++) {
                        carriedRs.push(pick.rs[i]!);
                        const ch = pick.checks[i]!;
                        carriedChecks.push({ index: idx, line: ch.line, driver: ch.driver });
                    }
                } else {
                    inline.push(pick);
                }
            }
            if (carriedRs.length > 0) {
                out.push({
                    rs: carriedRs,
                    batch: { drafts: carriedDrafts, rows: carriedRows, rowsOffset: 0n, partial: !exhausted, today, checks: carriedChecks },
                });
            }
            if (inline.length > 0) {
                inline.sort((a, b) => a.position - b.position);
                let runStart = 0;
                while (runStart < inline.length) {
                    let runEnd = runStart + 1;
                    while (runEnd < inline.length && inline[runEnd]!.position === inline[runEnd - 1]!.position + 1) runEnd++;
                    const runRows: SheetRowValue[] = [];
                    const runRs: number[] = [];
                    const runChecks: SheetReadyCheckValue[] = [];
                    const firstPos = inline[runStart]!.position;
                    for (let p = runStart; p < runEnd; p++) {
                        const pick = inline[p]!;
                        const idx = BigInt(runRows.length);
                        runRows.push(pick.entry);
                        for (let i = 0; i < pick.rs.length; i++) {
                            runRs.push(pick.rs[i]!);
                            const ch = pick.checks[i]!;
                            runChecks.push({ index: idx, line: ch.line, driver: ch.driver });
                        }
                    }
                    out.push({
                        rs: runRs,
                        batch: { drafts: EMPTY_DRAFTS, rows: runRows, rowsOffset: BigInt(firstPos), partial: !exhausted, today, checks: runChecks },
                    });
                    runStart = runEnd;
                }
            }
            return out;
        }
        const segments = runLayout.segments;
        const runs = new Map<number, { seg: RowSegment; rs: number[]; checks: SheetReadyCheckValue[] }>();
        for (const r of rs) {
            const it = rowAt(r);
            if (it === undefined || it.kind !== "real") continue;
            const seg = segmentOf(segments, it.residentIndex);
            const driverKey = driverKeyOf(it.row, driverColumn);
            let run = runs.get(seg.start);
            if (run === undefined) { run = { seg, rs: [], checks: [] }; runs.set(seg.start, run); }
            run.rs.push(r);
            run.checks.push({
                index: BigInt(it.residentIndex - seg.start),
                line: it.group !== undefined ? some(BigInt(it.group.index)) : none,
                driver: driverKey !== undefined ? some(driverKey) : none,
            });
        }
        if (runs.size === 0) return [];
        const last = segments[segments.length - 1];
        return [...runs.values()].map(({ seg, rs: at, checks }) => ({
            rs: at,
            batch: {
                drafts: shown.overSegment(rows, seg, seg === last ? rows.length : seg.end, drafts),
                rows: rows.slice(seg.start, seg === last ? undefined : seg.end),
                rowsOffset: BigInt(seg.position),
                partial: !exhausted,
                today,
                checks,
            },
        }));
    }, [rowAt, rows, runLayout, shown, drafts, driverColumn, exhausted, today]);
    // A row the sheet no longer draws — scrolled out of the rows read, or out of a narrowing's — that a host acts on by
    // its id (east-workspace#1915, B5): the wire context over a run of it alone, as a form's `initial` and its `updates`
    // are given it, and the batch of it alone its action column's gate is asked of. Its draft goes with it — the layer's
    // where the layer holds one, else the one given, encoded — so the bridge reads the source for nothing; the run being
    // the row alone, `partial` says other rows stand. Its place in the source is not known: `offset` and `rowsOffset`
    // name none.
    const encodeDraft = useMemo(() => encodeBeast2For(draftType), [draftType]);
    const heldDraftsOf = useCallback((row: SheetRowValue, draft: unknown): Map<string, Uint8Array> => {
        const own = drafts.has(row.id) || draft === undefined ? undefined : encodeDraft(draft);
        return own === undefined ? drafts : new Map([[row.id, own]]);
    }, [drafts, encodeDraft]);
    const heldBatchOf = useCallback((row: SheetRowValue, draft: unknown): SheetReadyBatchValue => {
        const driverKey = driverKeyOf(row, driverColumn);
        return {
            drafts: heldDraftsOf(row, draft), rows: [row], rowsOffset: 0n, partial: true, today,
            checks: [{ index: 0n, line: none, driver: driverKey !== undefined ? some(driverKey) : none }],
        };
    }, [heldDraftsOf, driverColumn, today]);
    const heldContextOf = useCallback((row: SheetRowValue, draft: unknown): SheetContextValue => {
        const driverKey = driverKeyOf(row, driverColumn);
        return {
            drafts: heldDraftsOf(row, draft),
            rowIndex: 0n,
            rowId: row.id,
            offset: 0n,
            line: none,
            row: row.cells,
            rows: [row],
            rowsOffset: 0n,
            partial: true,
            driver: driverKey !== undefined ? some(driverKey) : none,
            today,
        };
    }, [heldDraftsOf, driverColumn, today]);
    // The link editor predicts from the column's pending fill (B§4.5).
    const predictedLink = useCallback((r: number, key: string): SheetLinkValue | undefined => {
        const sugg = ui.sugg;
        if (sugg === null || sugg.anchorId !== idAt(r)) return undefined;
        const f = sugg.fill.get(key);
        return f !== undefined && f.cell.type === "Link" ? f.cell.value : undefined;
    }, [ui.sugg, idAt]);
    // A link column's options rule narrows what a row is offered.
    const allowedFor = useCallback((r: number, meta: SheetColumnMeta) => candidateCtxFor(r).allowed?.(meta), [candidateCtxFor]);
    const links = useSheetLinks({ drafts, shown, columns, registers, driver, driverColumn, body, rowAt, predictedLink, allowedFor, words });
    const { linkVocabularies, linkColumns, linkCellCtx, linkCtxFor } = links;
    const parseCtxFor = useCallback((r: number, meta: SheetColumnMeta): ParseContext => {
        let baseDate: Date | undefined;
        if (meta.kind === "date" && meta.base !== undefined) {
            const it = rowAt(r);
            const b = it !== undefined && it.kind === "real" ? it.row.cells.get(meta.base) : undefined;
            if (b !== undefined && b.type === "DateTime") baseDate = b.value;
        }
        const it = rowAt(r);
        const currentCell = it !== undefined && (it.kind === "real" || it.kind === "group") ? it.row.cells.get(meta.key) : undefined;
        return {
            ...candidateCtxFor(r),
            words,
            today,
            baseDate,
            wireContext: meta.kind === "custom" || meta.kind === "variant" ? wireContextFor(r) : undefined,
            linkVocab: meta.kind === "link" || meta.kind === "set" ? linkVocabularies.get(meta.key) : undefined,
            currentCell,
        };
    }, [rowAt, candidateCtxFor, words, today, wireContextFor, linkVocabularies]);
    return {
        allowedFor, blankLineRowOf, body, candidateCtxFor, cellAt, colCount, endPosition, entryTokenOf, heldBatchOf, heldContextOf, idAt, lensEnds,
        lensLayout, levelAt, linkCellCtx, linkColumns, linkCtxFor, linkVocabularies, memberAt, memberships, metaAt, parseCtxFor,
        rowAt, rowCount, rowLockAt, rowOf, rowSpace, wireBatchesFor, wireContextAt, wireContextFor, wireContextOf, writableAt,
    };
}

/** What {@link useSheetBody} gives the parts after it. */
export type SheetBody = ReturnType<typeof useSheetBody>;
