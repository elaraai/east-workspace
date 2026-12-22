/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The effect runner: what each of the machine's transitions leaves to the component — a write, a clear, a paste, a fill, a
 * copy, a removal, a focus, a scroll, a jump past the rows read — run once the store has its batch, each gesture one step
 * of the history.
 *
 * An edit a lock refuses is said twice (east-workspace#2079): in the footer, and where it was tried (`refuseEdit`) — at the
 * cell typed into or cleared, or at the first of the rows a delete left where it took none.
 *
 * @packageDocumentation
 */

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { none, some, variant } from "@elaraai/east";
import { focusKeySearch, getSomeorUndefined } from "@elaraai/east-ui-components";
import { refuseEdit } from "@elaraai/east-ui-components/internal";
import { lockText } from "../shared/lock.js";
import { NULL_CELL, cellIsBlank, controlCellOf, latencyOf, markOf, resolveMember, takesClear, type SheetBodyItem, type SheetColumnMeta, type SheetControlNoun } from "./model.js";
import type { SheetCellRefusalWord } from "./messages.js";
import { SHEET_PAGE_SIZE } from "./paging.js";
import { heldNarrowing, writeNarrowing, writeSheetViews } from "./view-state.js";
import { parseCell } from "./parse/index.js";
import { exportMatrix, layoutPaste, parseMatrix } from "./clipboard.js";
import { isBlankRowId, type SheetEffect } from "./sheet-state.js";
import { fillRows, same, type SheetControlCount, type SheetNotice } from "./sheet-types.js";
import { LATENCY_MS } from "./suggest.js";
import { editsOutOfPlace, pressOf, stepsInPlace } from "./steps.js";
import { subcellMetaOf, variantCaseOf, variantInvalidText, variantKindOf, variantSubcellIsInvalid } from "./variant.js";
import type { EditorFocusRequest } from "./Editor.js";
import type { SheetCellValue, SheetRowClickValue, SheetSelectionValue } from "./values.js";
import type { SheetDecode } from "./use-decode.js";
import type { SheetSession } from "./use-session.js";
import type { SheetBody } from "./use-body.js";
import type { SheetMachine } from "./use-machine.js";
import type { CellWrite, SheetWrites } from "./use-writes.js";
import type { SheetCopilot } from "./use-copilot.js";

/**
 * Whether ⌘F and ⌘/ in the grid have somewhere to go in its toolbar as it is laid out now — where the `focus.search`
 * effect puts the focus: the key search in either form, its box or folded to its icon (`focusKeySearch`), else the row's
 * first box, the rail's search. Where the row holds neither, the grid leaves the keys to the browser (#1889).
 *
 * @param toolbar - The toolbar's element, the frame's
 * @returns Whether the toolbar holds a box, or the key search's icon
 */
export function searchesIn(toolbar: HTMLElement | null): boolean {
    return (toolbar?.querySelector('input, [data-toolbar-item="seek"] [data-key-search="icon"]') ?? null) !== null;
}

/**
 * Runs the machine's effects (see the module docs).
 *
 * @param sheetDecode - The decoded columns, layout, callbacks, narrowing and row source
 * @param sheetSession - The store, the lens, the paging, the session and the rows
 * @param sheetBody - The body, the row space and the cells at each place
 * @param sheetMachine - The machine's context and dispatch
 * @param sheetWrites - The cell writes, the removal and the proposals' inserts
 * @param sheetCopilot - What asks the copilot to run
 * @returns The runner, and the refs and requests its effects reach
 */
export function useSheetEffects(sheetDecode: SheetDecode, sheetSession: SheetSession, sheetBody: SheetBody,
    sheetMachine: SheetMachine, sheetWrites: SheetWrites, sheetCopilot: SheetCopilot) {
    const {
        chrome, columns, copilotOn, declaredNoun, declaredViews, gridId, group, hostGrid, onRowClickFn, onSelectFn, onViewsChangeFn,
        registers, setViewsState, showColumns, triggers, viewsRef, words,
    } = sheetDecode;
    const { canEdit, dispatchStore, editingState, paging, recordGesture, store } = sheetSession;
    // The key a row stands under now: the one a gesture moved it to (`rowKey`) where it moved.
    const { under } = editingState;
    const { allowedFor, blankLineRowOf, cellAt, colCount, idAt, lensEnds, memberAt, metaAt, parseCtxFor, rowAt, rowLockAt, rowOf, rowSpace, writableAt } = sheetBody;
    const { dispatch, drainedFx, expectedNarrowing, followRing, jumpToElement, lensJumpTo } = sheetMachine;
    const { deleteRows, failed, gestureEvents, insertLooseProposals, insertProposal, writeCells } = sheetWrites;
    const { requestReady, requestRun } = sheetCopilot;
    // ── Effects ───────────────────────────────────────────────────────────
    const cardRef = useRef<HTMLDivElement | null>(null);
    // Where the toolbar's items are placed — the frame's toolbar: ⌘F looks
    // in it for the key search, else a search box.
    const toolbarRef = useRef<HTMLDivElement | null>(null);
    /**
     * A key's move across an unloaded run (#860), waiting for its window: the
     * source element it is headed for, the window its jump pins, where the
     * ring lands — the first row at or past the element, the last at or
     * before it, or the last there that is not blank padding — the column,
     * and the viewer's gestures counted when the key came.
     */
    const seekIntent = useRef<{ element: number; window: number; land: "first" | "last" | "end"; c: number; moves: number } | undefined>(undefined);
    /** The viewer's gestures on the ring — keys, presses — counted: a key's move across an unloaded run lands only if none came after it (#860). */
    const ringMoves = useRef(0);
    /**
     * Who asked for the driver's pending jump (#860): a key's move across an
     * unloaded run, the key search, a remount's restore of its scroll, or the
     * hidden pick's go to the row it revealed. The driver holds one jump — a
     * key's move gives way to one it did not ask for, and the search drops
     * only its own.
     */
    const jumpBy = useRef<"key" | "search" | "anchor" | "reveal" | undefined>(undefined);
    // A keyboard move's reveal (#860): bumped with every `scroll.to`, and read once the frame has asked for its row.
    const [revealSeq, setRevealSeq] = useState(0);
    const [editorFocus, setEditorFocus] = useState<EditorFocusRequest>({ seq: 0, selectAll: true });
    /**
     * The body item a scroll brings into view, and how: the row the ring or a
     * search lands on by the least scroll, and a new narrowing's first item at
     * the top (#1349) — under the lens it may be a band taller than the view,
     * which the least scroll would show by its end. The frame serves a target
     * whose index moved; a `fresh` one (`nonce`) it serves though its index is
     * the last one's — a jump asked for again, a new row put in the place of
     * the row the last target named.
     */
    const [scrollTarget, setScrollTargetState] = useState<{ index: number; align: "auto" | "start"; nonce: number } | undefined>(undefined);
    const setScrollTarget = useCallback((target: { index: number; align: "auto" | "start" }, fresh = false) => {
        setScrollTargetState((was) => ({ ...target, nonce: (was?.nonce ?? 0) + (fresh ? 1 : 0) }));
    }, []);
    /**
     * Why a cell takes no edit: it stands for columns folded away (east-workspace#1844); its row's lock, or its group's,
     * in the lock's words; a mark's lock, in its words; else its column is read only.
     */
    const lockedAt = useCallback((r: number, meta: SheetColumnMeta): SheetCellRefusalWord => {
        if (meta.fold !== undefined) return { why: "folded", header: meta.header };
        const rowLocked = rowLockAt(r);
        if (rowLocked !== undefined) return { why: "locked", words: rowLocked };
        const it = rowAt(r);
        const mark = markOf(meta, it?.kind === "real" || it?.kind === "group" ? it.row.cells : undefined);
        return mark?.lock === true ? { why: "locked", words: mark.words } : { why: "readOnly", header: meta.header };
    }, [rowAt, rowLockAt]);
    /**
     * Says at a cell why its lock keeps it from an edit (east-workspace#2079), in the lock's words; any other reason is
     * the footer's alone. A band's title is one cell over the group's first columns, and says it for each of them.
     */
    const refuseCell = useCallback((r: number, c: number, word: SheetCellRefusalWord) => {
        if (word.why !== "locked") return;
        const title = group !== undefined && c < group.titleSpan && rowAt(r)?.kind === "group";
        refuseEdit(document.getElementById(`${gridId}-${r}-${title ? 0 : c}`), lockText(word.words, words.m));
    }, [group, gridId, rowAt, words]);
    /**
     * Why a cell takes no edit in the grid, where it takes none: an action cell, which only its actions change; a locked
     * one, and one read only — a stamped one's among them; one that steps in place on an owned row, which takes no step
     * there (T9); one that edits out of place, which is edited where it opens, never in the grid (#1531). What a clear and
     * a fill leave as it is, and say why.
     */
    const takesNoEdit = useCallback((r: number, c: number, meta: SheetColumnMeta): SheetCellRefusalWord | undefined => {
        const it = rowAt(r);
        return meta.kind === "action" ? { why: "action", header: meta.header }
            : meta.kind === "stamped" || !writableAt(r, c) ? lockedAt(r, meta)
                : hostGrid !== undefined && stepsInPlace(meta) && (it?.kind === "real" || it?.kind === "group") && it.row.owned
                    ? { why: "owned", header: meta.header }
                    : editsOutOfPlace(meta, hostGrid) ? { why: "opens", header: meta.header } : undefined;
    }, [rowAt, writableAt, hostGrid, lockedAt]);
    /**
     * Whether a cell holds nothing for a gesture to change: a blank one. Never one that stands for columns folded away
     * (east-workspace#1844): it holds no cell of its own, which says nothing of theirs, so a clear and a fill that run
     * across it count it among what they leave, and say why.
     */
    const blankAt = useCallback((r: number, c: number, meta: SheetColumnMeta): boolean => meta.fold === undefined && cellIsBlank(cellAt(r, c)), [cellAt]);
    /**
     * What a fill of rows does with a cell (east-workspace#1915): the cell it copies from row `from` into row `r` at column
     * `c` — each value as its row holds it, never its text read again, which could name another member that shows the
     * same words — or why it leaves the cell as it is, or `undefined` where there is nothing to change: a blank into a
     * blank. What the fill's writes are made of, and what its handle's drag previews, cell by cell, so the drag shows
     * exactly what letting go writes. A cell that takes no edit, one whose value is never empty given a blank, one from
     * data given text it can't hold, and one its column's options rule (#844) does not offer the member copied are each
     * left as they were, and say why: the rule says what each row is offered, and a fill picks for it.
     */
    const fillCellAt = useCallback((from: number, r: number, c: number, meta: SheetColumnMeta):
        { cell: SheetCellValue } | { refused: SheetCellRefusalWord } | undefined => {
        const cell = cellAt(from, c) ?? NULL_CELL;
        // A blank into a blank changes nothing — but in a cell that holds no value, only a control (east-workspace#1915),
        // which the fill passes by all the same, and says so.
        if (cellIsBlank(cell) && blankAt(r, c, meta) && controlCellOf(meta.kind)?.holds !== false) return undefined;
        const why: SheetCellRefusalWord | undefined = takesNoEdit(r, c, meta)
            ?? (cellIsBlank(cell) && !takesClear(meta) ? { why: "noClear", header: meta.header }
                : (cell.type === "Invalid" || variantSubcellIsInvalid(cell)) && getSomeorUndefined(meta.raw.from) !== undefined
                    ? { why: "unread", header: meta.header, text: cell.type === "Invalid" ? cell.value : variantInvalidText(cell) ?? "" }
                    : undefined);
        if (why !== undefined) return { refused: why };
        const member = memberAt(from, c);
        const allowed = member === undefined ? undefined : allowedFor(r, meta);
        if (member !== undefined && allowed !== undefined && !allowed.has(member.key)) {
            return { refused: { why: "notOffered", header: meta.header, member: member.label !== "" ? member.label : member.key } };
        }
        if (cell.type === "Variant" && cell.value.value.type === "String") {
            const vKind = variantKindOf(meta);
            const vCase = vKind === undefined ? undefined : variantCaseOf(vKind, cell.value.tag);
            const subMeta = vCase === undefined ? undefined : subcellMetaOf(meta, vCase);
            const subAllowed = subMeta?.register === undefined ? undefined : allowedFor(r, subMeta);
            if (subAllowed !== undefined && !subAllowed.has(cell.value.value.value)) {
                const subMember = subMeta?.register === undefined ? undefined : resolveMember(registers, subMeta.register, cell.value.value.value);
                const label = subMember !== undefined && subMember.label !== "" ? subMember.label : cell.value.value.value;
                return { refused: { why: "notOffered", header: meta.header, member: label } };
            }
        }
        return { cell };
    }, [cellAt, blankAt, takesNoEdit, memberAt, allowedFor, registers]);
    const runEffects = useCallback((effects: readonly SheetEffect[]) => {
        gestureEvents.current = [];
        // No press's commit in hand as a batch starts: the ring follows the rows a press's commit moves in its batch alone.
        followRing(false);
        /**
         * What the writes so far are called in the history, where an effect names them — a fill of rows' `Fill down` or
         * `Fill up` (east-workspace#1915), whose writes are a paste's — else as their source names them. A Save of them
         * carries it.
         */
        let named: string | undefined;
        /** The writes so far as one gesture: one step of the history. */
        const recordSoFar = () => {
            try { recordGesture(gestureEvents.current, undefined, undefined, undefined, undefined, named); }
            catch (error) { failed(error); }
            finally { gestureEvents.current = []; named = undefined; }
        };
        /**
         * After a write: the ring follows an insert, a blank anchor's suggestions follow the new id, the copilot re-runs.
         * A press's commit (`follow`) leaves the ring where the press put it, on its row, which the machine follows by
         * identity as the write's rows land (east-workspace#1727's review).
         */
        const afterWrite = (r: number, res: { firstInserted: number | undefined; ids: string[] }, rerun: boolean, follow = false) => {
            const anchorBefore = idAt(r);
            if (follow) followRing(true);
            if (res.firstInserted !== undefined) {
                // The blank row became real at the end of the sheet: the ring
                // follows it, keeping whatever move the commit made.
                const delta = store.ui.sel.r - r;
                if (!follow) dispatchStore({ t: "patch", patch: { sel: { r: res.firstInserted + delta, c: store.ui.sel.c }, selEnd: null } });
                if (anchorBefore !== undefined && isBlankRowId(anchorBefore) && res.ids[0] !== undefined) {
                    dispatch({ t: "suggest.rekey", from: anchorBefore, to: res.ids[0] });
                }
            }
            if (rerun && copilotOn && res.ids[0] !== undefined) requestRun(res.ids[0], 0);
        };
        /**
         * The column an app's callback is told of: a declared column's key — none for a cell that stands for columns
         * folded away, which is no column of the app's (east-workspace#1844).
         */
        const columnKey = (meta: SheetColumnMeta | undefined) => (meta === undefined || meta.fold !== undefined ? none : some(meta.key));
        /** The ring's cell, told to the app (`onSelect`): a row's id, a line's group's and its key, a band's group's; the column. */
        const emitSelect = (r: number, c: number) => {
            if (onSelectFn === undefined) return;
            const it = rowAt(r);
            const meta = metaAt(r, c);
            const lg = it !== undefined && it.kind === "real" ? it.group : undefined;
            const sel: SheetSelectionValue = {
                rowId: it !== undefined && it.kind === "real" ? some(lg !== undefined ? lg.row.id : it.row.id) : it !== undefined && it.kind === "group" ? some(it.row.id) : none,
                line: lg !== undefined ? some(lg.key) : none,
                key: columnKey(meta),
            };
            queueMicrotask(() => onSelectFn(sel));
        };
        /**
         * A paste's fill over rows and columns (east-workspace#1915): each cell takes the cell `valueAt` gives it, in place.
         * A band takes none, as it takes no copy and no paste (G9): it stands in for its group, and is no row of the fill's.
         * A cell that takes no edit, one whose value is never empty given a blank and one from data given text it can't hold
         * are each left as they were and counted, the first's reason kept; a blank given to a blank changes nothing, and
         * counts for nothing ({@link blankAt}).
         */
        const fill = (r0: number, r1: number, c0: number, c1: number, valueAt: (r: number, c: number, meta: SheetColumnMeta) => SheetCellValue | undefined) => {
            const writes: CellWrite[] = [];
            let rows = 0;
            let skipped = 0;
            let refused: SheetCellRefusalWord | undefined;
            for (let r = r0; r <= r1; r++) {
                const it = rowAt(r);
                if (it === undefined || it.kind === "group") continue;
                rows += 1;
                for (let c = c0; c <= c1; c++) {
                    const meta = metaAt(r, c);
                    const cell = meta === undefined ? undefined : valueAt(r, c, meta);
                    // A blank given to a blank changes nothing — but to a cell that holds no value, only a control
                    // (east-workspace#1915), which the fill passes by all the same, and counts.
                    if (meta === undefined || cell === undefined || (cellIsBlank(cell) && blankAt(r, c, meta) && controlCellOf(meta.kind)?.holds !== false)) continue;
                    const why: SheetCellRefusalWord | undefined = takesNoEdit(r, c, meta)
                        ?? (cellIsBlank(cell) && !takesClear(meta) ? { why: "noClear", header: meta.header }
                            : (cell.type === "Invalid" || variantSubcellIsInvalid(cell)) && getSomeorUndefined(meta.raw.from) !== undefined
                                ? { why: "unread", header: meta.header, text: cell.type === "Invalid" ? cell.value : variantInvalidText(cell) ?? "" }
                                : undefined);
                    if (why !== undefined) {
                        skipped += 1;
                        refused ??= why;
                        continue;
                    }
                    writes.push({ r, c, cell });
                }
            }
            return { writes, rows, skipped, refused };
        };
        for (const eff of effects) {
            switch (eff.t) {
                case "write": {
                    const meta = metaAt(eff.r, eff.c);
                    const cell = eff.cell ?? NULL_CELL;
                    if (meta === undefined) break;
                    // A cell locked since the editor opened takes no write, nor a blank a cell whose value is never empty,
                    // nor text no column reads a column from data, which keeps none: the footer says why.
                    const refused: SheetCellRefusalWord | undefined = !writableAt(eff.r, eff.c) ? lockedAt(eff.r, meta)
                        : cellIsBlank(cell) && !takesClear(meta) ? { why: "noClear", header: meta.header }
                            : (cell.type === "Invalid" || variantSubcellIsInvalid(cell)) && getSomeorUndefined(meta.raw.from) !== undefined
                                ? { why: "unread", header: meta.header, text: cell.type === "Invalid" ? cell.value : variantInvalidText(cell) ?? "" }
                                : undefined;
                    if (refused !== undefined) {
                        dispatchStore({ t: "patch", patch: { msg: { id: "editRefused", word: refused } } });
                        refuseCell(eff.r, eff.c, refused);
                        break;
                    }
                    const res = writeCells([{ r: eff.r, c: eff.c, cell }], "typed");
                    afterWrite(eff.r, res, triggers.size === 0 || triggers.has(meta.key), eff.follow === true);
                    break;
                }
                case "refuse": {
                    // An edit tried on a cell its lock keeps from one (east-workspace#2079).
                    const meta = metaAt(eff.r, eff.c);
                    if (meta === undefined) break;
                    const word = lockedAt(eff.r, meta);
                    dispatchStore({ t: "patch", patch: { msg: { id: "editRefused", word } } });
                    refuseCell(eff.r, eff.c, word);
                    break;
                }
                case "write.many": {
                    // A cell locked since the fill was proposed keeps its value (#1560).
                    const writes = eff.writes.filter((w) => writableAt(eff.r, w.c));
                    if (writes.length === 0) break;
                    const res = writeCells(writes.map((w) => ({ r: eff.r, c: w.c, cell: w.cell })), eff.source);
                    afterWrite(eff.r, res, true);
                    break;
                }
                case "gesture.end":
                    recordSoFar();
                    break;
                case "open": {
                    const meta = columns.list[eff.c];
                    if (meta === undefined) break;
                    // A cell that stands for columns folded away (east-workspace#1844): the host shows them, and the ring
                    // goes to the first as the grid draws them (`columns.changed`).
                    if (meta.fold !== undefined) {
                        showColumns?.(meta.fold.columns.map((held) => held.key));
                        break;
                    }
                    // A cell that edits out of place (#1531): the host opens it once this commit is drawn, as `onSelect` is told of a move.
                    const key = meta.key;
                    const onOpen = hostGrid?.onOpen;
                    if (onOpen !== undefined) queueMicrotask(() => onOpen(eff.r, key));
                    break;
                }
                case "insert.rows": {
                    let afterR = eff.anchorR;
                    let lastId: string | undefined;
                    const anchorItem = rowAt(eff.anchorR);
                    if (anchorItem !== undefined && anchorItem.kind === "real" && anchorItem.loose !== undefined) {
                        // Under a loose row (#846): new loose rows after it.
                        lastId = insertLooseProposals(eff.anchorR, eff.rows).at(-1);
                    } else {
                        for (const [i, p] of eff.rows.entries()) {
                            const landed = insertProposal(afterR, p.cells, group !== undefined ? i : 0);
                            if (landed === undefined) break;
                            lastId = landed.id;
                            if (group === undefined) afterR = landed.r;
                        }
                    }
                    if (lastId === undefined) break;
                    // Re-anchor on the row just taken: the rest are already waiting, else look forward again.
                    if (eff.rest.length > 0) requestReady(lastId, { anchorId: lastId, fill: new Map(), rows: eff.rest, pending: [] });
                    else if (copilotOn) requestRun(lastId, 0);
                    break;
                }
                case "clear": {
                    const writes: CellWrite[] = [];
                    // The cells it leaves as they were, and why the first was: the footer says so.
                    let kept = 0;
                    let refused: SheetCellRefusalWord | undefined;
                    // ⌫ on one cell alone (#1585): it says why it leaves that cell as it is, though the cell is blank.
                    const one = eff.r0 === eff.r1 && eff.c0 === eff.c1;
                    for (let r = eff.r0; r <= eff.r1; r++) {
                        for (let c = eff.c0; c <= eff.c1; c++) {
                            const meta = metaAt(r, c);
                            if (meta === undefined || !canEdit) continue;
                            // Each cell a clear leaves as it is says why, as a paste does (#1585): one that takes no edit in the
                            // grid, and one whose value isn't an option.
                            const why: SheetCellRefusalWord | undefined = takesNoEdit(r, c, meta)
                                ?? (!takesClear(meta) ? { why: "noClear", header: meta.header } : undefined);
                            // A blank has nothing to clear — but that one cell is told why all the same, unless only that it can't be empty.
                            if (blankAt(r, c, meta) && (!one || why === undefined || why.why === "noClear")) continue;
                            if (why !== undefined) {
                                kept += 1;
                                refused ??= why;
                                continue;
                            }
                            writes.push({ r, c, cell: NULL_CELL });
                        }
                    }
                    if (writes.length > 0) writeCells(writes, "typed");
                    if (refused !== undefined) {
                        dispatchStore({ t: "patch", patch: { msg: { id: "clearRefused", n: kept, cleared: writes.length, word: refused } } });
                        if (one) refuseCell(eff.r0, eff.c0, refused);
                    }
                    break;
                }
                case "delete.rows": {
                    if (!canEdit) break;
                    const out = deleteRows(eff.r0, eff.r1);
                    // Nothing went, and no lock kept it.
                    if (out.n === 0 && out.left.length === 0) break;
                    if (out.n === 0) {
                        // Every one a lock kept: the first of them drawn says why (east-workspace#2079).
                        for (let r = eff.r0; r <= eff.r1; r++) {
                            const why = rowLockAt(r);
                            const row = why === undefined ? null : cardRef.current?.querySelector(`[data-slot="row"][data-row="${r}"]`) ?? null;
                            if (why === undefined || row === null) continue;
                            refuseEdit(row, lockText(why, words.m));
                            break;
                        }
                    }
                    const msg: SheetNotice = {
                        id: "deleted", n: out.n, what: out.what, noun: declaredNoun?.singular, nouns: declaredNoun?.plural, left: out.left,
                        // The group is left empty: ⌫ again removes it.
                        again: out.emptiedBandR !== undefined,
                    };
                    if (out.emptiedBandR !== undefined) {
                        dispatchStore({ t: "patch", patch: {
                            sel: { r: out.emptiedBandR, c: 0 }, selEnd: { r: out.emptiedBandR, c: Math.max(0, colCount - 1) },
                            msg,
                        } });
                    } else {
                        dispatchStore({ t: "patch", patch: { msg } });
                    }
                    break;
                }
                case "copy": {
                    // A band never copies (G9): a whole-group selection copies its lines.
                    const text = exportMatrix(cellAt, columns.list, eff, words, (r) => { const k = rowAt(r)?.kind; return k === "group"; });
                    if (typeof navigator !== "undefined" && navigator.clipboard !== undefined) {
                        void navigator.clipboard.writeText(text).catch(() => {});
                    }
                    break;
                }
                case "paste": {
                    if (!canEdit) break;
                    const matrix = parseMatrix(eff.text);
                    if (matrix.length === 0) break;
                    // One cell over a range of more than one fills every cell of it, and one row as wide as the range over
                    // more than one of its rows fills each row, each value under its own column (east-workspace#1915); any
                    // other block lands from the ring's cell, as it always has.
                    const { range } = eff;
                    const rangeRows = range.r1 - range.r0 + 1;
                    const rangeCols = range.c1 - range.c0 + 1;
                    const line = matrix.length === 1 ? matrix[0] : undefined;
                    const across = line !== undefined && line.length > 1 ? layoutPaste(matrix, columns.list, range.c0) : undefined;
                    if (line !== undefined && (across === undefined ? rangeRows * rangeCols > 1 : rangeRows > 1 && across.width === rangeCols)) {
                        // What each of the range's columns takes: the one cell, laid there as a paste lays it, or the row's own.
                        const textAt = new Map<number, string>();
                        if (across !== undefined) for (const p of across.cells) textAt.set(p.c, p.text);
                        else {
                            for (let c = range.c0; c <= range.c1; c++) {
                                const one = layoutPaste(matrix, columns.list, c).cells[0];
                                if (one !== undefined) textAt.set(c, one.text);
                            }
                        }
                        // Each cell's text read as that cell reads it, on its own row.
                        const out = fill(range.r0, range.r1, range.c0, range.c1, (r, c, meta) => {
                            const text = textAt.get(c);
                            if (text === undefined) return undefined;
                            const outcome = parseCell(meta, text, parseCtxFor(r, meta));
                            return outcome.kind === "unrecognised" ? variant("Invalid", text) : outcome.kind === "cell" ? outcome.cell : NULL_CELL;
                        });
                        // A fill whose new rows' keys are refused writes nothing, and the footer says why (#1536).
                        const res = out.writes.length > 0 ? writeCells(out.writes, "pasted") : undefined;
                        if (res?.refused === true) break;
                        dispatchStore({ t: "patch", patch: {
                            msg: { id: "filled", rows: out.rows, cols: rangeCols, skipped: out.skipped, wrote: res !== undefined && res.ids.length > 0, refused: out.refused },
                        } });
                        break;
                    }
                    const laid = layoutPaste(matrix, columns.list, eff.c);
                    const writes: CellWrite[] = [];
                    let skipped = 0;
                    // The cells holding a control it passes by — action cells (T7), button cells (east-workspace#1915) — each
                    // kind's counted in its own noun: said apart, never as unrecognised (the hand test's F18).
                    const controls = new Map<SheetControlNoun, number>();
                    // Why the first cell it skips is left as it was, where that is known: the footer says so.
                    let refused: SheetCellRefusalWord | undefined;
                    // On a grouped sheet a paste lands on the anchor's group — its lines from the ring, its blank line, then new lines past it — never across a band (G9).
                    const anchor = rowAt(eff.r);
                    const gid = group !== undefined && anchor !== undefined && (anchor.kind === "real" || anchor.kind === "blank") ? anchor.group?.row.id : undefined;
                    // On a loose row (#846): the loose rows from the ring down, then new loose rows after the last of them — never across a band.
                    const isLoose = (it: SheetBodyItem | undefined): boolean => it !== undefined && it.kind === "real" && it.loose !== undefined;
                    let looseEnd: number | undefined;
                    if (isLoose(anchor)) for (looseEnd = eff.r; isLoose(rowAt(looseEnd + 1)); looseEnd++);
                    if (group !== undefined && gid === undefined && looseEnd === undefined) break;
                    const blankR = gid !== undefined ? blankLineRowOf(gid) : looseEnd;
                    for (const p of laid.cells) {
                        const meta = columns.list[p.c];
                        if (meta === undefined) continue;
                        // A cell holding a control takes no paste (T7, east-workspace#1915); a cell that edits out of place takes
                        // it where it edits (#1531) — said so, or why it takes none there either (#1585).
                        const control = controlCellOf(meta.kind);
                        if (control !== undefined) { controls.set(control.noun, (controls.get(control.noun) ?? 0) + 1); continue; }
                        const r = eff.r + p.dr;
                        // A stamped or read-only column takes none, and is said as skipped, and why (#1585) — a stand-in for
                        // columns folded away among them (east-workspace#1844).
                        if (meta.kind === "stamped" || !meta.editable) { skipped += 1; refused ??= lockedAt(r, meta); continue; }
                        if (editsOutOfPlace(meta, hostGrid)) {
                            skipped += 1;
                            refused ??= writableAt(r, p.c) ? { why: "opens", header: meta.header } : lockedAt(r, meta);
                            continue;
                        }
                        const outcome = parseCell(meta, p.text, parseCtxFor(Math.min(r, blankR ?? r), meta));
                        const cell = outcome.kind === "unrecognised" ? variant("Invalid", p.text) : outcome.kind === "cell" ? outcome.cell : NULL_CELL;
                        // A blank lands only where the cell takes a clear, text no column reads only where it can stand —
                        // a column from data keeps none — and a cell it lands on in place only when it takes an edit, never
                        // one that steps in place on an owned row, which takes no step there (T9): each is said as skipped,
                        // and why.
                        const kept: SheetCellRefusalWord | undefined = cellIsBlank(cell) && !takesClear(meta) ? { why: "noClear", header: meta.header }
                            : (outcome.kind === "unrecognised" || variantSubcellIsInvalid(cell)) && getSomeorUndefined(meta.raw.from) !== undefined ? { why: "unread", header: meta.header, text: p.text }
                                : undefined;
                        if (kept !== undefined) {
                            skipped += 1;
                            refused ??= kept;
                            continue;
                        }
                        const inPlace = { r, c: p.c, cell };
                        const it = rowAt(r);
                        const owned = hostGrid !== undefined && stepsInPlace(meta) && (it?.kind === "real" || it?.kind === "group") && it.row.owned;
                        const lands = writableAt(r, p.c) && !owned;
                        const why = (): SheetCellRefusalWord => (owned && writableAt(r, p.c) ? { why: "owned", header: meta.header } : lockedAt(r, meta));
                        if (looseEnd !== undefined) {
                            if (r > looseEnd) writes.push({ r: looseEnd, c: p.c, cell, extra: r - looseEnd });
                            else if (lands) writes.push(inPlace);
                            else { skipped += 1; refused ??= why(); }
                            continue;
                        }
                        if (gid !== undefined) {
                            const target = rowAt(r);
                            const inPlan = target !== undefined && (target.kind === "real" || target.kind === "blank") && target.group?.row.id === gid;
                            if (inPlan && (blankR === undefined || r <= blankR) && lands) writes.push(inPlace);
                            else if (blankR !== undefined && r > blankR) writes.push({ r: blankR, c: p.c, cell, extra: r - blankR });
                            else skipped += 1;
                            continue;
                        }
                        if (lands) writes.push(inPlace);
                        else { skipped += 1; refused ??= why(); }
                    }
                    // A paste whose new rows' keys are refused writes nothing, and the footer says why (#1536).
                    if (writes.length > 0 && writeCells(writes, "pasted").refused === true) break;
                    const wide = Math.max(1, laid.width);
                    // What it pasted stays selected. A paste that wrote nothing leaves the selection as it was: a block
                    // selected over cells nothing was pasted into, one value pasted next would fill (east-workspace#1915).
                    const pasted = writes.length > 0 ? { selEnd: { r: eff.r + matrix.length - 1, c: Math.min(colCount - 1, eff.c + wide - 1) } } : {};
                    dispatchStore({ t: "patch", patch: {
                        ...pasted,
                        msg: {
                            id: "pasted", rows: matrix.length, cols: matrix[0]?.length ?? 0, skipped, wrote: writes.length > 0, refused,
                            controls: [...controls].map(([noun, n]): SheetControlCount => ({ noun, n })),
                        },
                    } });
                    break;
                }
                case "fill.rows": {
                    // The fill handle let go, or ⌘D (east-workspace#1915): each row it fills takes its source row's cells,
                    // as `fillCellAt` makes them — the cells the handle's drag previewed.
                    if (!canEdit) break;
                    const sourceOf = fillRows(eff.s0, eff.s1, eff.t0, eff.t1, eff.up, (r) => rowAt(r)?.kind === "group");
                    const writes: CellWrite[] = [];
                    let rows = 0;
                    let skipped = 0;
                    let refused: SheetCellRefusalWord | undefined;
                    for (let r = eff.t0; r <= eff.t1; r++) {
                        const from = sourceOf.get(r);
                        if (from === undefined || rowAt(r) === undefined) continue;
                        rows += 1;
                        for (let c = eff.c0; c <= eff.c1; c++) {
                            const meta = metaAt(r, c);
                            const made = meta === undefined ? undefined : fillCellAt(from, r, c, meta);
                            if (made === undefined) continue;
                            if ("refused" in made) {
                                skipped += 1;
                                refused ??= made.refused;
                                continue;
                            }
                            writes.push({ r, c, cell: made.cell });
                        }
                    }
                    named = eff.up ? "Fill up" : "Fill down";
                    // A fill whose new rows' keys are refused writes nothing, and the footer says why (#1536).
                    const res = writes.length > 0 ? writeCells(writes, "pasted") : undefined;
                    if (res?.refused === true) break;
                    const wrote = res !== undefined && res.ids.length > 0;
                    // The handle's fill selects what it filled with its source once anything is written, as a paste selects
                    // what it pasted: the ring on the source's edge away from the rows filled, the app told where it moved.
                    const grow = wrote ? eff.grow : undefined;
                    if (grow !== undefined && !same(grow.sel, store.ui.sel)) emitSelect(grow.sel.r, grow.sel.c);
                    dispatchStore({ t: "patch", patch: {
                        ...(grow === undefined ? {} : { sel: grow.sel, selEnd: grow.selEnd }),
                        msg: { id: "filledRows", up: eff.up, rows, cols: eff.c1 - eff.c0 + 1, from: eff.from, to: eff.to, skipped, wrote, refused },
                    } });
                    break;
                }
                case "focus.sheet":
                    cardRef.current?.focus({ preventScroll: true });
                    break;
                case "focus.editor":
                    setEditorFocus((f) => ({ seq: f.seq + 1, selectAll: eff.selectAll }));
                    break;
                case "emit.select":
                    emitSelect(eff.r, eff.c);
                    break;
                case "emit.rowClick": {
                    // A click on a row (east-workspace#1727): a row's id, a line's group's and its place among the
                    // group's lines, a band's group's; the column as `onSelect` names it, none for the row's number. A
                    // blank padding row and a proposal are no rows.
                    if (onRowClickFn === undefined) break;
                    const it = rowAt(eff.r);
                    if (it === undefined || (it.kind !== "real" && it.kind !== "group")) break;
                    const meta = eff.c === null ? undefined : metaAt(eff.r, eff.c);
                    const lg = it.kind === "real" ? it.group : undefined;
                    const click: SheetRowClickValue = {
                        // The key the row stands under now (east-workspace#1727's review): a press and its release in one
                        // task are run before the commit the press made renders, a row it moved still under the key it left.
                        rowId: under(lg !== undefined ? lg.row.id : it.row.id),
                        index: lg !== undefined ? some(BigInt(lg.index)) : none,
                        column: columnKey(meta),
                    };
                    queueMicrotask(() => onRowClickFn(click));
                    break;
                }
                case "emit.press": {
                    // A cell's control pressed (east-workspace#1915): its column's call, once, with the key the row stands
                    // under now, in a microtask as a row's click is — no draft, and no step of the history.
                    const it = rowAt(eff.r);
                    if (it === undefined || it.kind !== "real") break;
                    const press = pressOf(metaAt(eff.r, eff.c));
                    if (press === undefined) break;
                    const id = under(it.row.id);
                    queueMicrotask(() => press(id));
                    break;
                }
                case "scroll.to": {
                    const bi = rowSpace.bodyIndexOf[eff.r];
                    if (bi !== undefined) setScrollTarget({ index: bi, align: "auto" });
                    setRevealSeq((n) => n + 1);
                    break;
                }
                case "seek.step":
                case "seek.edge": {
                    // Across an unloaded run (#860): the window beyond is fetched the
                    // way a key search jumps, and the ring lands once it is in (`use-jumps.ts`).
                    const step = eff.t === "seek.step";
                    if (lensEnds !== undefined) {
                        // Under the lens (#1349): into the stretch it has not read past the rows it draws — a step's or a
                        // page's the nearest that way, crossing in at its edge, as a grouped sheet's page does, for the
                        // lens's rows are no run of elements; an end's the narrowing's first or last — read where it is
                        // by the lens's jump, the rows shown drawn meanwhile, and the ring lands on its row once the lens
                        // has drawn it (`use-jumps.ts`).
                        const span = step ? (eff.dir > 0 ? lensEnds.after : lensEnds.before) : eff.edge === "first" ? lensEnds.first : lensEnds.last;
                        if (span === undefined) break;
                        const forward = step ? eff.dir > 0 : eff.edge === "first";
                        const element = forward ? span.from : span.to;
                        seekIntent.current = { element, window: element, land: forward ? "first" : step ? "last" : "end", c: eff.c, moves: ringMoves.current };
                        jumpBy.current = "key";
                        lensJumpTo(element);
                        break;
                    }
                    const edge = step
                        ? (eff.dir > 0 ? paging.tail?.from : paging.head?.to)
                        : eff.edge === "first" ? 0 : paging.total !== undefined && paging.total > 0 ? paging.total - 1 : undefined;
                    if (edge === undefined) break;
                    // A page (#1398, CL10): a page's rows on from the row it pages from — on a flat sheet each row an
                    // element, so the element a page on — into the run, and never past the source's ends; a grouped sheet's
                    // rows are not its elements, and its page crosses into the run at its edge.
                    const page = step ? eff.page : undefined;
                    const from = page === undefined || group !== undefined ? undefined : rowAt(page.from);
                    const paged = page === undefined || from === undefined || (from.kind !== "real" && from.kind !== "blank") ? undefined
                        : from.position + (eff.t === "seek.step" && eff.dir > 0 ? page.rows : -page.rows);
                    const last = paging.total !== undefined && paging.total > 0 ? paging.total - 1 : paging.tail?.to;
                    const element = paged === undefined ? edge
                        : step && eff.dir > 0 ? Math.min(last ?? paged, Math.max(edge, paged)) : Math.max(0, Math.min(edge, paged));
                    const land = step ? (eff.dir > 0 ? "first" : "last") : eff.edge === "first" ? "first" : "end";
                    seekIntent.current = { element, window: Math.floor(element / SHEET_PAGE_SIZE), land, c: eff.c, moves: ringMoves.current };
                    jumpBy.current = "key";
                    // Fetch, then move (#1398, CL10): the rows shown stand in, retained, the ring where it is, until the
                    // window it goes to is in — then the ring lands there in the commit that draws it (`use-jumps.ts`).
                    jumpToElement(element, true);
                    break;
                }
                case "select.id": {
                    // The body has re-formed (a fold-all): the ring re-finds its group's band by id.
                    const r = rowOf(eff.id);
                    if (r !== undefined) dispatch({ t: "select.set", r, c: eff.c });
                    break;
                }
                case "schedule.suggest": {
                    // The copilot runs against the row as it would be, after the kind's latency (B§3).
                    if (!copilotOn) break;
                    const edit = store.ui.edit;
                    if (edit === null) break;
                    const id = idAt(edit.r);
                    if (id === undefined) break;
                    const kind = metaAt(edit.r, edit.c)?.kind ?? "text";
                    requestRun(id, eff.latency === "instant" || latencyOf(kind) === "instant" ? LATENCY_MS.instant : LATENCY_MS.idle);
                    break;
                }
                case "emit.views": {
                    // The views land locally at once (the interactive-state pattern) and reach the host in a microtask.
                    const next = eff.views;
                    setViewsState({ over: declaredViews, views: next });
                    viewsRef.current = next;
                    queueMicrotask(() => writeSheetViews(next, onViewsChangeFn));
                    break;
                }
                case "slice.write": {
                    // The sheet's own write places the ring itself: the change detector must not move it.
                    // Every source takes its narrowing, as a view saved it (#1345) — as the rail holds it, a clause on a
                    // field the page scopes the page's (#1621), so what the detector reads back is what was written.
                    expectedNarrowing.current = chrome === undefined ? eff.state : heldNarrowing(chrome, eff.state);
                    // Choices no index answers with the page's scope are refused, said in the footer as a failed gesture is.
                    if (chrome !== undefined) {
                        try { writeNarrowing(chrome, eff.state); } catch (error) { failed(error); }
                    }
                    break;
                }
                case "focus.search": {
                    // The key search, in either form — its box, or folded to its icon its popover (#1221); else the first box in
                    // the row. The grid takes the keys only where there is one (`searchesIn`).
                    if (focusKeySearch(toolbarRef.current)) break;
                    const input = toolbarRef.current?.querySelector<HTMLInputElement>("input");
                    input?.focus();
                    input?.select();
                    break;
                }
            }
        }
        recordSoFar();
    }, [recordGesture, failed, writeCells, deleteRows, insertProposal, insertLooseProposals, columns, group, declaredNoun, words, metaAt, lockedAt, refuseCell, rowLockAt, takesNoEdit, blankAt, fillCellAt, blankLineRowOf, canEdit, cellAt, colCount, parseCtxFor, onRowClickFn, onSelectFn, rowAt, rowOf, rowSpace, store.ui.sel, store.ui.edit, writableAt, idAt, copilotOn, triggers, requestRun, requestReady, dispatch, followRing, under, declaredViews, onViewsChangeFn, chrome, paging.head, paging.tail, paging.total, jumpToElement, lensEnds, lensJumpTo, hostGrid, dispatchStore, expectedNarrowing, gestureEvents, setViewsState, viewsRef, setScrollTarget, showColumns]);
    // Each effectful event's batch, once and in order, each one gesture: every batch since the last drain — a press and
    // its release dispatched in one task among them — never the last alone.
    useLayoutEffect(() => {
        const from = drainedFx.current;
        if (store.fxSeq === from) return;
        drainedFx.current = store.fxSeq;
        for (const batch of store.fx) if (batch.seq > from) runEffects(batch.effects);
    }, [store.fxSeq, store.fx, drainedFx, runEffects]);
    return {
        cardRef, editorFocus, fillCellAt, jumpBy, revealSeq, ringMoves, runEffects, scrollTarget, seekIntent, setScrollTarget,
        toolbarRef,
    };
}

/** What {@link useSheetEffects} gives the parts after it. */
export type SheetEffects = ReturnType<typeof useSheetEffects>;
