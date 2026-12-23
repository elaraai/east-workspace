/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The action buttons: an action column's cells, its Menu and its form, a case taken on a row or down a range as one
 * transaction, the strip over an action, the inspector's action field, a phone's bottom container — the ring's action
 * bar, or its cell editor — and a case taken on rows a host names by their ids (east-workspace#1915, B5): a Record's
 * ticked rows, those the grid no longer draws among them, as the host holds them.
 *
 * @packageDocumentation
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { StringType, equalFor, fromEastTypeValue, variant } from "@elaraai/east";
import { Sheet } from "@elaraai/e3-ui/internal";
import { baselineOf } from "@elaraai/east-ui-components/internal";
import { optionPayload } from "../query/steps/shape.js";
import { NULL_CELL, TITLE_KEY, cellText, cellWritable, lineId, resolveMember as resolveRegisterMember, type SheetColumnMeta } from "./model.js";
import { selectionRect } from "./sheet-state.js";
import type { EntryVersion } from "./transactions.js";
import { editsOutOfPlace, stepsInPlace } from "./steps.js";
import { actionCell, actionColumnOf, canTake, gatesOf, machineOffer, offerOf, verbOf, type ActionCase, type ActionColumn, type SheetActionGateValue } from "./actions/model.js";
import { createActionStore, type SheetActionHost } from "./actions/host.js";
import { ActionForm, ActionMenu, type ActionOverlayState } from "./actions/ActionOverlay.js";
import { ActionPanel, type ActionPanelApi } from "./actions/ActionPanel.js";
import { ActionBar } from "./actions/ActionBar.js";
import { followRows } from "./items.js";
import { rowNameOf, withCell } from "./local-rows.js";
import type { DraftEdit } from "./use-editing.js";
import type { SheetCellValue, SheetRowValue } from "./values.js";
import type { SheetEntryActions, SheetEntryOffer, SheetHost } from "./parts.js";
import type { SheetDecode } from "./use-decode.js";
import type { SheetSession } from "./use-session.js";
import type { SheetBody } from "./use-body.js";
import type { SheetMachine } from "./use-machine.js";
import type { CellWrite, SheetWrites } from "./use-writes.js";
import type { SheetEffects } from "./use-effects.js";
import type { SheetInput } from "./use-input.js";
import { rowLockReason } from "./lock.js";

const cellEqual = equalFor(Sheet.Types.Cell);
const stringEqual = equalFor(StringType);
const OPEN_GATE: SheetActionGateValue = variant("open", null);

/** The dwell before the strip previews the action the pointer rests on, and the grace before it lets it go (P8, N5). */
const PREVIEW_MS = 120;

/**
 * How far either side of a row a sibling-dependent action column's gate (`scope === "siblings"`) is asked with it
 * (east-workspace#1915): the rows drawn around it, so the action cells a view draws find their answers in one batch.
 */
const GATE_REACH = 128;

/**
 * How far around a row an entry-local action column's gate (`scope !== "siblings"`) batches on a cache miss
 * (east-workspace#1946): roughly one viewport ahead (and a small cushion behind), so each miss decodes only the
 * visible neighbourhood (~1 ms) instead of 257 rows at once.
 */
const GATE_REACH_LOCAL_BACK = 8;
const GATE_REACH_LOCAL_AHEAD = 32;

/**
 * Test-only performance probe for Sheet action columns (east-workspace#1946):
 * records store bumps and gate batch evaluations so Tier 1 deterministic
 * work-budget tests can assert zero bumps on scroll and O(checked) batch sizes.
 */
export interface SheetActionPerfProbe {
    bump(): void;
    gateBatch(columnKey: string, checkedCount: number, rowsSent: number, draftsSent: number): void;
}

let sheetActionPerfProbe: SheetActionPerfProbe | undefined;

/** Install (or clear) the test-only Sheet action perf probe. Test use only. */
export function setSheetActionPerfProbe(probe: SheetActionPerfProbe | undefined): void {
    sheetActionPerfProbe = probe;
}

/** Per-entry cached gate answers for an entry-local action column (`scope !== "siblings"`), auto-GC'd with the entry row. */
interface EntryGateRecord {
    readonly revision: Uint8Array | undefined;
    readonly dayMs: number;
    readonly answers: Map<number, SheetActionGateValue>;
}

/** Why a row may not act, as the footer says it (east-workspace#1915, B5-6, B5-10). */
type ActionCant = SheetEntryOffer["cant"][number]["why"];

/** Rows a host names by their ids, as an overlay it opened holds them (east-workspace#1915, B5). */
interface RowsAt {
    readonly kind: "rows";
    /** The rows, by their ids, in the host's order. */
    readonly ids: readonly string[];
    /** What the host holds of those the grid no longer draws. */
    readonly held: ReadonlyMap<string, EntryVersion> | undefined;
    /** The host's words for the rows: the form's head and the step's notice. */
    readonly name: string | undefined;
    /** The action column's key. */
    readonly key: string;
}

/**
 * Where an open overlay takes its case: an action cell's rows, by their ids — the cell's own, and a range's down its
 * column — or the rows a host names by theirs.
 */
type OverlayAt = { readonly kind: "grid"; readonly id: string; readonly ids: readonly string[]; readonly key: string } | RowsAt;

/** What a host's rows are offered with no action column to offer it. */
const NO_OFFER: SheetEntryOffer = { cases: [], cant: [] };

/** A form's key while it is open — its rows' first id, its column and its case: what is typed in it stays as the rows move. */
function formKeyOf(at: OverlayAt, c: ActionCase): string {
    return at.kind === "grid" ? `${at.id}:${at.key}:${c.name}` : `rows:${at.ids[0] ?? ""}:${at.key}:${c.name}`;
}

/**
 * Builds the action column's host and what it opens (see the module docs).
 *
 * @param host - What the frame hands the parts
 * @param sheetDecode - The decoded columns, layout, callbacks, narrowing and row source
 * @param sheetSession - The store, the lens, the paging, the session and the rows
 * @param sheetBody - The body, the row space and the cells at each place
 * @param sheetMachine - The machine's context and dispatch
 * @param sheetWrites - The cell writes, the removal and the proposals' inserts
 * @param sheetEffects - The effect runner and what its effects reach
 * @param sheetInput - The cells' and the grid's handlers
 * @returns The action host, its overlay, the phone's bar and cell editor, and a case taken on rows a host names
 */
export function useSheetActions(host: SheetHost, sheetDecode: SheetDecode, sheetSession: SheetSession,
    sheetBody: SheetBody, sheetMachine: SheetMachine, sheetWrites: SheetWrites, sheetEffects: SheetEffects,
    sheetInput: SheetInput) {
    const {
        allColumns, columns, decodedRows, gridId, group, hostGrid, phoneFrame, readOnly, registers, rowKeys, words,
    } = sheetDecode;
    const {
        barClosedAt, canEdit, day, dispatchStore, draftVersion, drawnOf, editingState, layer, lens, lensDrawn, paging, recordGesture, rows, session,
        setBarClosedAt, sourceRows, ui,
    } = sheetSession;
    const { entryTokenOf, heldBatchOf, heldContextOf, idAt, metaAt, rowAt, rowOf, wireBatchesFor, wireContextFor, writableAt } = sheetBody;
    const { dispatch, rowSpaceSlots, seenRows } = sheetMachine;
    const { emitEdit, failed, gestureEvents, writeCells } = sheetWrites;
    const { cardRef } = sheetEffects;
    const { actionApi, ringGesture } = sheetInput;
    // ── The action column (#1475–#1477) ────────────────────────────────
    // Every row's action cells ask one host, held still for the sheet's life (#858); what they read is the sheet as it
    // stands (`actionApi`, made afresh each render), and its store tells them to look again as the rows, the drafts or
    // the overlay move — only they draw again. A taken action is one transaction (T1): its field's new case, the cells
    // its `updates` writes on the row and on its group's band, and the entry drawn again as the record would show it.
    // Its gate, a form's `initial` and each `updates` are handed the day the sheet reads its cells at (east-workspace#1915):
    // the session's, held while an edit is open, as the cells from data and the marks are read at.
    const hasActions = useMemo(() => allColumns.list.some((col) => col.kind === "action"), [allColumns]);
    const hasSiblingActions = useMemo(() => allColumns.list.some((col) => actionColumnOf(col)?.scope === "siblings"), [allColumns]);
    // Columns whose underlying row field is non-optional: used by the O(1) undrafted completeness check for `scope === "draft"` gates.
    const requiredColumnKeys = useMemo(
        () => allColumns.list
            .filter((col) => col.kind !== "button" && col.raw.from.type === "none" && optionPayload(fromEastTypeValue(col.raw.dataType)) === undefined)
            .map((col) => col.key),
        [allColumns],
    );
    const rowsRevision = decodedRows !== undefined ? decodedRows : (lensDrawn ? lens.revision : paging.revision);
    const actionStore = useMemo(createActionStore, []);
    // The overlay is held by its rows' ids, never their places: a window landing above them, or a row another session
    // adds, moves them, and a place would then name another row — the one a pick would take its case on. A cell's is
    // drawn at its rows' places as they stand, and closes once one of them is gone. One a host opened for the rows it
    // names by their ids (east-workspace#1915, B5) hangs from the host's control, and its case is taken on the rows as
    // they stand when it is taken — those the grid no longer draws as the host holds them.
    const [heldOverlay, setHeldOverlay] = useState<{ overlay: ActionOverlayState; at: OverlayAt } | undefined>(undefined);
    // Where the keyboard goes once a host's overlay closes, or a host's button case is taken: back to the control that
    // asked for it — or, where the host draws it no more, its case gone from what the rows are offered now, to the
    // grid. Asked once what the gesture moved is drawn.
    const refocus = useRef<HTMLElement | undefined>(undefined);
    const openOnGrid = (overlay: ActionOverlayState, r: number, rs: readonly number[], key: string) => {
        const id = idAt(r);
        const ids = rs.flatMap((at) => { const held = idAt(at); return held === undefined ? [] : [held]; });
        if (id === undefined || ids.length !== rs.length) return;
        refocus.current = undefined;
        setHeldOverlay({ overlay, at: { kind: "grid", id, ids, key } });
    };
    const openOnRows = (overlay: ActionOverlayState, at: RowsAt) => {
        refocus.current = undefined;
        setHeldOverlay({ overlay, at });
    };
    // A cell's overlay at its rows' places as they stand now; none while one of them is gone.
    const gridAt = useMemo((): { r: number; rs: readonly number[]; key: string } | undefined => {
        const at = heldOverlay?.at;
        if (at === undefined || at.kind !== "grid") return undefined;
        const r = rowOf(at.id);
        const rs = at.ids.flatMap((id) => { const placed = rowOf(id); return placed === undefined ? [] : [placed]; });
        return r === undefined || rs.length !== at.ids.length ? undefined : { r, rs, key: at.key };
    }, [heldOverlay, rowOf]);
    const actionOverlay = heldOverlay === undefined || (heldOverlay.at.kind === "grid" && gridAt === undefined) ? undefined : heldOverlay.overlay;
    // The overlay as the last render drew it, and a cell's rows' places: what its Menu's and its form's calls act on.
    const overlayNow = useRef<{ open: { overlay: ActionOverlayState; at: OverlayAt }; grid: { r: number; rs: readonly number[]; key: string } | undefined } | undefined>(undefined);
    overlayNow.current = actionOverlay === undefined || heldOverlay === undefined ? undefined : { open: heldOverlay, grid: gridAt };
    // The action the pointer rests on, previewed in the strip (P8), and the dwell before it shows or goes.
    const [actionPreview, setActionPreview] = useState<{ r: number; key: string; c: ActionCase } | undefined>(undefined);
    const previewTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    useEffect(() => () => { if (previewTimer.current !== undefined) clearTimeout(previewTimer.current); }, []);
    const actionHost = useMemo<SheetActionHost>(() => ({
        subscribe: actionStore.subscribe,
        version: actionStore.version,
        offer: (r, key) => actionApi.current?.offer(r, key),
        controls: (r, key) => actionApi.current?.controls(r, key) ?? false,
        startable: (r, key) => actionApi.current?.startable(r, key) ?? false,
        held: (r, key) => actionApi.current?.held(r, key),
        dirty: (r, key) => actionApi.current?.dirty(r, key) ?? false,
        next: (r, key, c, anchor) => actionApi.current?.next(r, key, c, anchor),
        more: (r, key, anchor) => actionApi.current?.more(r, key, anchor),
        preview: (r, key, c) => actionApi.current?.preview(r, key, c),
    }), [actionStore, actionApi]);
    /** The action cell at a row: its row, its column and its machine — a line's or a flat row's, never a band's or a blank's. */
    const actionAt = (r: number, key: string) => {
        const it = rowAt(r);
        const meta = allColumns.byKey.get(key);
        const column = actionColumnOf(meta);
        if (it === undefined || it.kind !== "real" || meta === undefined || column === undefined) return undefined;
        return { it, meta, column, cell: it.row.cells.get(key), lg: it.group };
    };
    // The gate's answers at the day (east-workspace#1915, east-workspace#1946):
    // - For draft-only action columns (`column.scope === "draft"`, no `blocked`), an untouched stored row with no
    //   missing required wire cell and no `Invalid` cell is complete by construction and resolves `open` in O(1);
    //   drafted or potentially incomplete rows fall through to `column.gate` and cache per entry and revision.
    // - For entry-local action columns (`column.scope === "entry"` — plain grouped sheet with `blocked`), answers are
    //   cached in a WeakMap keyed by `(column, entryRow)` with the entry's immutable draft/carried-entry revision token
    //   and `day`. Scrolling, window landings, and unrelated row edits never invalidate cached entries, and evicted
    //   rows GC automatically.
    // - For sibling-dependent action columns (`column.scope === "siblings"` — flat or loose rows with `blocked`),
    //   answers are cached by row-space index for the current body, drafts and day.
    const entryGatesRef = useRef<WeakMap<ActionColumn, WeakMap<SheetRowValue, EntryGateRecord>>>(new WeakMap());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a cache for sibling-dependent gates: what its answers were asked over moves it.
    const siblingGates = useMemo(() => new WeakMap<ActionColumn, Map<number, SheetActionGateValue>>(), [wireBatchesFor, day, draftVersion]);
    const dayMs = day.getTime();
    /** Whether an undrafted stored wire row has every non-optional cell populated and no `Invalid` cell. */
    const undraftedRowComplete = (row: SheetRowValue): boolean => {
        for (let i = 0; i < requiredColumnKeys.length; i++) {
            const c = row.cells.get(requiredColumnKeys[i]!);
            if (c !== undefined && c.type === "Null") return false;
        }
        for (const c of row.cells.values()) {
            if (c.type === "Invalid") return false;
        }
        return true;
    };
    /** Looks up a row's cached gate answer in O(1) without decoding or lifting anything. */
    const readCachedGate = (r: number, column: ActionColumn): SheetActionGateValue | undefined => {
        if (column.scope === "siblings") return siblingGates.get(column)?.get(r);
        const tok = entryTokenOf(r);
        if (tok === undefined) return undefined;
        if (column.scope === "draft" && !tok.drafted) {
            const it = rowAt(r);
            if (it !== undefined && it.kind === "real" && undraftedRowComplete(it.row)) return OPEN_GATE;
        }
        const rec = entryGatesRef.current.get(column)?.get(tok.entry);
        if (rec === undefined || rec.revision !== tok.revision || rec.dayMs !== dayMs) return undefined;
        return rec.answers.get(tok.line);
    };
    /** Stores one gate answer in the entry-local or sibling cache. */
    const writeCachedGate = (r: number, column: ActionColumn, answer: SheetActionGateValue): void => {
        if (column.scope === "siblings") {
            let map = siblingGates.get(column);
            if (map === undefined) { map = new Map<number, SheetActionGateValue>(); siblingGates.set(column, map); }
            map.set(r, answer);
            return;
        }
        const tok = entryTokenOf(r);
        if (tok === undefined) return;
        let byEntry = entryGatesRef.current.get(column);
        if (byEntry === undefined) { byEntry = new WeakMap<SheetRowValue, EntryGateRecord>(); entryGatesRef.current.set(column, byEntry); }
        let rec = byEntry.get(tok.entry);
        if (rec === undefined || rec.revision !== tok.revision || rec.dayMs !== dayMs) {
            rec = { revision: tok.revision, dayMs, answers: new Map<number, SheetActionGateValue>() };
            byEntry.set(tok.entry, rec);
        }
        rec.answers.set(tok.line, answer);
    };
    /** The answer a gate gave a row: every row it is asked of has one. */
    const answerOf = (answer: SheetActionGateValue | undefined, key: string): SheetActionGateValue => {
        if (answer === undefined) throw new Error(`the gate of the action column "${key}" gave a row no answer`);
        return answer;
    };
    /** Asks the gate of rows at a column it has not answered yet: those its machine offers something, which alone ask it (`offerOf`). */
    const askGates = (key: string, column: ActionColumn, rs: Iterable<number>): void => {
        const asked = new Set<number>();
        for (const r of rs) {
            if (asked.has(r) || readCachedGate(r, column) !== undefined) continue;
            const a = actionAt(r, key);
            if (a !== undefined && machineOffer(column, a.cell).length > 0) asked.add(r);
        }
        if (asked.size === 0) return;
        for (const { rs: at, batch } of wireBatchesFor([...asked], column.scope === "siblings")) {
            sheetActionPerfProbe?.gateBatch(key, batch.checks.length, batch.rows.length, batch.drafts.size);
            const answers = gatesOf(column, batch, day);
            for (let i = 0; i < at.length; i++) {
                const answer = answers[i];
                if (answer !== undefined) writeCachedGate(at[i]!, column, answer);
            }
        }
    };
    /** A row's answer from its column's gate: where it has none yet, asked with the rows drawn around it. */
    const gateAt = (r: number, key: string, column: ActionColumn): SheetActionGateValue => {
        const known = readCachedGate(r, column);
        if (known !== undefined) return known;
        const siblings = column.scope === "siblings";
        const back = siblings ? GATE_REACH : GATE_REACH_LOCAL_BACK;
        const ahead = siblings ? GATE_REACH : GATE_REACH_LOCAL_AHEAD;
        const around = [r];
        for (let k = Math.max(0, r - back); k <= r + ahead; k++) if (k !== r) around.push(k);
        askGates(key, column, around);
        return answerOf(readCachedGate(r, column), key);
    };
    /**
     * A row an action is taken on: one the grid draws, at its row-space row; or one a host names by its id that the grid
     * no longer draws (east-workspace#1915, B5-5), as the session holds it or the host does.
     */
    interface ActionTarget {
        /** Its row-space row, where the grid draws it. */
        readonly r: number | undefined;
        /** Its row as the grid draws it — or would, at the day: what its lock, its gate and its facts are read off. */
        readonly row: SheetRowValue;
        /**
         * Where the grid does not draw it, the row its writes are made over: the one the gesture begins from, so that no
         * other cell of it reads as changed. The grid's rows are written through their cells.
         */
        readonly base: SheetRowValue;
        /** Its action column. */
        readonly meta: SheetColumnMeta;
        /** The column's machine. */
        readonly column: ActionColumn;
        /** Its action cell. */
        readonly cell: SheetCellValue | undefined;
        /** A line's group, on a grouped sheet. */
        readonly lg: NonNullable<ReturnType<typeof actionAt>>["lg"];
        /** The wire context a form's `initial` and its `updates` are handed. */
        readonly ctx: () => ReturnType<typeof wireContextFor>;
        /**
         * Whether it may act now: its gate's answer at the day — where the grid draws it, from the batch of rows asked
         * around it (east-workspace#1915); else asked of it alone.
         */
        readonly gate: () => SheetActionGateValue;
        /** What the gesture begins from where the session holds none of it: the host's version, its row read at the day. */
        readonly begins: EntryVersion | undefined;
    }
    /** A rule cell's text on a row (an action column's summary, name or title), if it holds one. */
    const ruleText = (row: SheetRowValue, key: string | undefined): string | undefined => {
        const cell = key === undefined ? undefined : row.cells.get(key);
        return cell?.type === "String" && cell.value !== "" ? cell.value : undefined;
    };
    /** The row at a row-space row an action is taken on, as the grid draws it. */
    const targetAt = (r: number, key: string): ActionTarget | undefined => {
        const a = actionAt(r, key);
        return a === undefined ? undefined
            : { r, row: a.it.row, base: a.it.row, meta: a.meta, column: a.column, cell: a.cell, lg: a.lg, ctx: () => wireContextFor(r), gate: () => gateAt(r, key, a.column), begins: undefined };
    };
    const startOf = editingState.original;
    /**
     * The row of an id an action is taken on (east-workspace#1915, B5-5): as the grid draws it, where it does; else as the
     * session holds it — its draft — or, where the session holds none of it, as the host held it while the grid drew it,
     * its row read again at the day. None for a row the drafts remove, nor for one neither holds: it is not read.
     */
    const targetOf = (id: string, key: string, held: ReadonlyMap<string, EntryVersion> | undefined): ActionTarget | undefined => {
        const r = rowOf(id);
        if (r !== undefined) return targetAt(r, key);
        const meta = allColumns.byKey.get(key);
        const column = actionColumnOf(meta);
        if (meta === undefined || column === undefined || layer.removed.has(id)) return undefined;
        let own: EntryVersion | undefined;
        try { own = startOf(id); } catch { own = undefined; }
        // What the gesture begins from (`use-editing.ts`' `record`): the session's version where it holds one, else the host's.
        const fromHost = own === undefined || (own.draft === undefined && own.wire === undefined);
        const version = fromHost ? held?.get(id) : own;
        if (version?.draft === undefined || version.wire === undefined) return undefined;
        const row = drawnOf(version);
        if (row === undefined) return undefined;
        const draft: unknown = version.draft;
        return {
            r: undefined, row, base: fromHost ? row : version.wire, meta, column, cell: row.cells.get(key), lg: undefined,
            ctx: () => heldContextOf(row, draft),
            gate: () => answerOf(gatesOf(column, heldBatchOf(row, draft), day)[0], key),
            begins: fromHost ? { ...version, wire: row } : undefined,
        };
    };
    /**
     * Asks the gate of every row the grid draws among targets at once (east-workspace#1915): a gesture over many rows —
     * a range, a host's ticked rows — reads each one's answer from one batch.
     */
    const warmTargets = (targets: readonly (ActionTarget | undefined)[]): void => {
        const first = targets.find((t) => t !== undefined);
        if (first !== undefined) askGates(first.meta.key, first.column, targets.flatMap((t) => (t?.r === undefined ? [] : [t.r])));
    };
    /** A value in words: a register member by its label, anything else as its column prints it. */
    const said = (cell: SheetCellValue, meta: SheetColumnMeta): string => {
        const member = meta.register !== undefined && cell.type === "String" ? resolveRegisterMember(registers, meta.register, cell.value) : undefined;
        return member !== undefined && member.label !== "" ? member.label : cellText(cell, meta, words);
    };
    /** What a case's `updates` would write on a row, as facts (R5): each cell it changes, `{header} {value}`, the row's then the band's. */
    const factsOf = (t: ActionTarget, c: ActionCase, bytes: Uint8Array): { updates: ReturnType<NonNullable<ActionCase["updates"]>> | undefined; facts: string[] } => {
        const updates = c.updates?.(bytes, t.ctx(), new Date(), day);
        const facts: string[] = [];
        // The row's cells in the columns' order (R5), then the band's, named by the group: `WO-1042 On hold`.
        for (const meta of allColumns.list) {
            const cell = updates?.row.get(meta.key);
            if (cell === undefined || cellEqual(t.row.cells.get(meta.key) ?? NULL_CELL, cell)) continue;
            facts.push(`${meta.header} ${said(cell, meta)}`);
        }
        const groupName = t.lg !== undefined ? rowKeys.drawnOfText(t.lg.row.id) : undefined;
        for (const [k, cell] of updates?.group ?? []) {
            const meta = group?.cells.get(k);
            if (meta === undefined || (t.lg !== undefined && cellEqual(t.lg.row.cells.get(k) ?? NULL_CELL, cell))) continue;
            facts.push(`${groupName ?? meta.header} ${said(cell, meta)}`);
        }
        return { updates, facts };
    };
    /** What a case's `updates` would write at an action cell, as facts (R5). */
    const actionFacts = (r: number, key: string, c: ActionCase, bytes: Uint8Array): { facts: string[] } => {
        const t = targetAt(r, key);
        return t === undefined ? { facts: [] } : factsOf(t, c, bytes);
    };
    /**
     * Whether a row may act now, and what it is offered (T9, B5-6): nothing on a sheet read only, nor where its cell
     * takes no edit — its column takes none, a mark locks it (#1560), a system owns the row — nor where its gate holds
     * it, nor where its machine offers nothing further. A lock that passes — a run of the optimiser out — is no row's
     * reason: a take asks it, and a host draws its controls off while it holds.
     */
    const standingOf = (t: ActionTarget): { offered: readonly ActionCase[] } | { cant: ActionCant } => {
        if (readOnly || !cellWritable(t.meta, t.row.cells) || (t.lg?.row ?? t.row).owned) return { cant: { why: "readOnly" } };
        // A locked row, or one of a locked group, takes no case (#1560): it says so in its lock's own words.
        const locked = rowLockReason(t.row) ?? rowLockReason(t.lg?.row);
        if (locked !== undefined) return { cant: { why: "blocked", reason: locked } };
        const offer = offerOf(t.column, t.cell, t.gate);
        if (offer.incomplete !== undefined) return { cant: { why: "incomplete", fields: offer.incomplete } };
        if (offer.blocked !== undefined) return { cant: { why: "blocked", reason: offer.blocked } };
        return offer.offered.length === 0 ? { cant: { why: "offers", verbs: [] } } : { offered: offer.offered };
    };
    /** Why a row may not take a case now — one not read, one that may not act, one not offered it — or `undefined` where it may. */
    const cantOf = (t: ActionTarget | undefined, c: ActionCase): ActionCant | undefined => {
        if (t === undefined) return { why: "unread" };
        const standing = standingOf(t);
        if ("cant" in standing) return standing.cant;
        return standing.offered.some((o) => stringEqual(o.name, c.name)) ? undefined : { why: "offers", verbs: standing.offered.map(verbOf) };
    };
    /** The menu's head and the form's eyebrow name the row (M5, F4): its name and title rule cells, else its number. */
    const actionHead = (r: number, key: string): { name: string | undefined; title: string | undefined } => {
        const a = actionAt(r, key);
        if (a === undefined) return { name: undefined, title: undefined };
        const name = ruleText(a.it.row, a.column.name) ?? (a.lg !== undefined ? words.m.lineName({ number: String(a.lg.number), group: ruleText(a.lg.row, TITLE_KEY) ?? rowKeys.drawnOfText(a.lg.row.id) }) : words.m.rowName({ number: String(a.it.position + 1) }));
        return { name, title: ruleText(a.it.row, a.column.title) };
    };
    /**
     * A row as a refusal names it (B5-10): as the host names its rows — a Record's by its title — else, drawn, as its
     * action column's Menu does; else by its name rule, its title or its text; else by its key.
     */
    const nameOf = (id: string, t: ActionTarget | undefined, held: ReadonlyMap<string, EntryVersion> | undefined): string => {
        const row = t?.row ?? held?.get(id)?.wire ?? session.originals.get(id)?.wire;
        if (row === undefined) return rowKeys.drawnOfText(id);
        const named = hostGrid?.name?.(row, columns) ?? (t?.r !== undefined ? actionHead(t.r, t.meta.key).name : ruleText(row, t?.column.name));
        return named ?? rowNameOf(row, allColumns) ?? rowKeys.drawnOfText(id);
    };
    /** Whether every row may take a case now: else nothing is, and the footer says the first that may not, and why (B5-10). */
    const mayTake = (targets: readonly { id: string; t: ActionTarget | undefined }[], held: ReadonlyMap<string, EntryVersion> | undefined, c: ActionCase): boolean => {
        warmTargets(targets.map(({ t }) => t));
        for (const { id, t } of targets) {
            const cant = cantOf(t, c);
            if (cant === undefined) continue;
            dispatchStore({ t: "patch", patch: { msg: { id: "actionRefused", verb: c.label, why: { row: nameOf(id, t, held), cant } } } });
            return false;
        }
        return true;
    };
    const projectEntry = editingState.project;
    /** The entry drawn again as the record would show its draft: its summary and every rule cell read the new case. */
    const projectionOf = (entry: string): DraftEdit => (version: EntryVersion): EntryVersion => {
        const projected = projectEntry(entry, version.draft, version.wire);
        if (projected === undefined || version.wire === undefined) return version;
        const keys = version.wire.lines;
        return { ...version, wire: { ...projected, id: version.wire.id, lines: projected.lines.map((line, i) => ({ ...line, key: keys[i]?.key ?? line.key })) } };
    };
    /**
     * Take a case with its value on rows, as one transaction (T1, T8, B5-4): on each, its field's new case, the cells its
     * `updates` writes on the row and on its group's band, and its entry drawn again as the record would show its draft —
     * a row the grid draws through its cells, one it does not over its row as the gesture begins from it. Every row must
     * be offered the case now, or nothing is taken and the footer says which may not, and why (B5-10); an `updates` that
     * throws takes nothing either, saying so. `name` names the rows in the step's notice — a host's words, `4 presses`.
     */
    const takeTargets = (targets: readonly { id: string; t: ActionTarget | undefined }[], held: ReadonlyMap<string, EntryVersion> | undefined,
        key: string, c: ActionCase, value: unknown, name?: string): boolean => {
        if (!canEdit || !editingState.available || targets.length === 0 || !mayTake(targets, held, c)) return false;
        const writes: CellWrite[] = [];
        const events: Parameters<typeof emitEdit>[0][] = [];
        const begun = new Map<string, EntryVersion>();
        const edits = new Map<string, DraftEdit>();
        const facts: string[] = [];
        try {
            const bytes = c.encode(value);
            const taking = actionCell(c, bytes);
            for (const { id, t } of targets) {
                if (t === undefined) continue;
                const taken = factsOf(t, c, bytes);
                if (targets.length === 1) for (const fact of taken.facts) facts.push(fact);
                if (t.r !== undefined) {
                    const r = t.r;
                    writes.push({ r, c: -1, key, cell: taking });
                    for (const [k, cell] of taken.updates?.row ?? []) writes.push({ r, c: -1, key: k, cell });
                    const bandR = t.lg !== undefined ? rowOf(t.lg.row.id) : undefined;
                    if (bandR !== undefined) for (const [k, cell] of taken.updates?.group ?? []) writes.push({ r: bandR, c: -1, key: k, cell, force: true });
                } else {
                    // A row the grid no longer draws (B5-5): a commit for each cell it changes, over the row the gesture
                    // begins from — its version's own, or the host's read at the day — so nothing else of it reads as changed.
                    let row = t.base;
                    const commit = (k: string, cell: SheetCellValue) => {
                        if (allColumns.byKey.get(k) === undefined || cellEqual(row.cells.get(k) ?? NULL_CELL, cell)) return;
                        row = withCell(row, k, cell);
                        events.push(variant("commit", { rowId: id, offset: 0n, key: k, row, source: variant("typed", null) }));
                    };
                    commit(key, taking);
                    for (const [k, cell] of taken.updates?.row ?? []) commit(k, cell);
                    if (t.begins !== undefined) begun.set(id, t.begins);
                }
                const entry = t.lg !== undefined ? t.lg.row.id : t.row.id;
                edits.set(entry, projectionOf(entry));
            }
        } catch (error) {
            console.error(`[Sheet] the action "${c.name}" failed on column "${key}":`, error);
            dispatchStore({ t: "patch", patch: { msg: { id: "actionRefused", verb: c.label, why: { threw: error instanceof Error ? error.message : String(error) } } } });
            return false;
        }
        gestureEvents.current = [];
        let recorded = false;
        try {
            if (writes.length > 0) writeCells(writes, "typed");
            for (const event of events) emitEdit(event);
            recorded = recordGesture(gestureEvents.current, undefined, "action", edits, undefined, c.label, undefined, begun.size > 0 ? begun : undefined);
        } catch (error) {
            failed(error);
        } finally {
            gestureEvents.current = [];
        }
        if (!recorded) return false;
        // What the strip previewed is taken: the ring's cell says itself again (P8).
        if (previewTimer.current !== undefined) { clearTimeout(previewTimer.current); previewTimer.current = undefined; }
        setActionPreview(undefined);
        const first = targets[0]?.t;
        const named = name ?? (targets.length > 1 ? words.m.inspectorSeveral({ n: targets.length, count: words.number(targets.length), lines: group !== undefined })
            : first === undefined ? undefined : ruleText(first.row, first.column.name));
        dispatchStore({ t: "patch", patch: { msg: { id: "text", text: words.m.noticeActionTaken({ state: c.state, name: named, n: facts.length, count: words.number(facts.length), facts }) } } });
        return true;
    };
    /** Take a case with its value on rows the grid draws, as one transaction (T1, T8). */
    const takeAction = (rs: readonly number[], key: string, c: ActionCase, value: unknown): boolean =>
        takeTargets(rs.map((r) => ({ id: idAt(r) ?? "", t: targetAt(r, key) })), undefined, key, c, value);
    /**
     * The rows an action at a cell is taken on (T8): a range down the action column, every one of its rows an action
     * row; else the cell's own row.
     */
    const actionRows = (r: number, key: string): number[] => {
        const ci = columns.list.findIndex((col) => stringEqual(col.key, key));
        const rect = selectionRect(ui);
        if (ui.selEnd === null || rect.c0 !== ci || rect.c1 !== ci || r < rect.r0 || r > rect.r1 || rect.r0 === rect.r1) return [r];
        const rs: number[] = [];
        for (let k = rect.r0; k <= rect.r1; k++) if (actionAt(k, key) !== undefined) rs.push(k);
        return rs.length === 0 ? [r] : rs;
    };
    /** What every row of a range is offered (T8): the first row's offer, less a case another row is not offered — none while any row may not act. */
    const rangeOffer = (rs: readonly number[], key: string): ActionCase[] => {
        const targets = rs.map((r) => targetAt(r, key));
        warmTargets(targets);
        const offers: (readonly ActionCase[])[] = [];
        for (const t of targets) {
            const standing = t === undefined ? undefined : standingOf(t);
            if (standing === undefined || "cant" in standing) return [];
            offers.push(standing.offered);
        }
        const [head, ...rest] = offers;
        return (head ?? []).filter((c) => rest.every((o) => o.some((x) => stringEqual(x.name, c.name))));
    };
    /** What a form opens with on a row (F10): the case's `initial`, else the row's value while it holds this case, else nothing. */
    const initialOfTarget = (t: ActionTarget, c: ActionCase): unknown => {
        try {
            return c.initial !== undefined ? c.decode(c.initial(t.ctx(), day))
                : t.cell?.type === "Action" && stringEqual(t.cell.value.case, c.name) ? c.decode(t.cell.value.value) : undefined;
        } catch (error) {
            console.error(`[Sheet] the form of "${c.name}" could not open with its value:`, error);
            return undefined;
        }
    };
    /** What a form opens with at an action cell (F10). */
    const initialOf = (r: number, key: string, c: ActionCase): unknown => {
        const t = targetAt(r, key);
        return t === undefined ? undefined : initialOfTarget(t, c);
    };
    /**
     * What a form over rows opens with (F10, T8, B5-4): the value every one of them would open with, where they agree by
     * East's equality at the case's type — a lone row's, its own; else nothing, and it asks afresh. A row not read, or
     * one that would open with nothing, agrees with none.
     */
    const initialOver = (targets: readonly (ActionTarget | undefined)[], c: ActionCase): unknown => {
        const [first, ...rest] = targets;
        const value = first === undefined ? undefined : initialOfTarget(first, c);
        if (value === undefined) return undefined;
        for (const t of rest) {
            const other = t === undefined ? undefined : initialOfTarget(t, c);
            if (other === undefined || !c.equal(value, other)) return undefined;
        }
        return value;
    };
    const openForm = (r: number, key: string, c: ActionCase, anchor: HTMLElement, part: "next" | "more", rs: readonly number[] = [r]) => {
        if (actionAt(r, key) === undefined) return;
        const head = actionHead(r, key);
        // A range's form asks once (T8): it opens on the value every row of it would open with, where they agree — else
        // afresh — and its answer goes to every row.
        openOnGrid({ kind: "form", part, anchor, case: c, initial: initialOver(rs.map((row) => targetAt(row, key)), c), name: head.name, meta: head.title }, r, rs, key);
    };
    /**
     * A host's rows' form (B5-4): headed by the host's words for them, opening on the value every row would open with,
     * where they agree — a lone row's, its own — else afresh.
     */
    const formOnRows = (at: RowsAt, c: ActionCase, anchor: HTMLElement, part: "next" | "more") => {
        openOnRows({ kind: "form", part, anchor, case: c, initial: initialOver(at.ids.map((id) => targetOf(id, at.key, at.held)), c), name: at.name, meta: undefined }, at);
    };
    /** What taking a case with a value would write, worded (F8, R2). */
    const consequenceAt = (r: number, key: string, c: ActionCase, value: unknown): string => {
        try { return words.m.actionSets({ facts: actionFacts(r, key, c, c.encode(value)).facts }); }
        catch { return ""; }
    };
    /** Whether a row takes actions at a column (T9): a sheet that takes edits, a cell it writes that no mark locks (#1560), a row neither owned nor locked. */
    const actionWritable = (r: number, key: string): boolean => {
        const a = actionAt(r, key);
        return a !== undefined && canEdit && cellWritable(a.meta, a.it.row.cells)
            && !(a.lg?.row ?? a.it.row).owned && rowLockReason(a.it.row) === undefined && rowLockReason(a.lg?.row) === undefined;
    };
    const ringOn = (r: number, key: string) => {
        const c = columns.list.findIndex((col) => stringEqual(col.key, key));
        if (c >= 0) { ringGesture(); dispatch({ t: "select.move", r, c }); }
    };
    /**
     * A press on a cell's control takes no focus of its own (K1), so the grid takes it: ⏎ then takes the next case, and
     * ⌘Z undoes the one taken — from a page whose focus was never in the grid too (review of #1481, finding 1). An
     * overlay the press opens moves the focus into itself, and gives it back to the grid as it closes (K6).
     */
    const focusOnPress = () => { cardRef.current?.focus({ preventScroll: true }); };
    const closeOverlay = () => {
        const open = heldOverlay;
        setHeldOverlay(undefined);
        // What the overlay's items previewed goes with it, taken or not (P9; F2 of the hand retest).
        if (previewTimer.current !== undefined) { clearTimeout(previewTimer.current); previewTimer.current = undefined; }
        setActionPreview(undefined);
        // A host's gives the focus back to the control that opened it (B5).
        if (open?.at.kind === "rows") { refocus.current = open.overlay.anchor; return; }
        // Focus goes back to the grid, whose ring is on the cell (K6) — unless another overlay took its place.
        queueMicrotask(() => { if (overlayNow.current === undefined) cardRef.current?.focus({ preventScroll: true }); });
    };
    useEffect(() => {
        const anchor = refocus.current;
        if (anchor === undefined || heldOverlay !== undefined) return;
        refocus.current = undefined;
        (anchor.isConnected ? anchor : cardRef.current)?.focus({ preventScroll: true });
    });
    actionApi.current = !hasActions ? undefined : {
        offer: (r, key) => {
            const a = actionAt(r, key);
            if (a === undefined) return undefined;
            return offerOf(a.column, a.cell, canEdit && editingState.available ? () => gateAt(r, key, a.column) : undefined);
        },
        // Owned rows, a read-only sheet, a column that takes no edit, and a phone's frame show the state alone (T9, X4).
        controls: (r, key) => actionWritable(r, key) && !phoneFrame,
        // A phone's cell with nothing taken, its row free to act and offered a case now: `▶ Start` (SH7).
        startable: (r, key) => {
            if (!phoneFrame || !actionWritable(r, key) || !editingState.available) return false;
            const a = actionAt(r, key);
            if (a === undefined || a.cell?.type === "Action") return false;
            return canTake(offerOf(a.column, a.cell, () => gateAt(r, key, a.column)));
        },
        held: (r, key) => (gridAt !== undefined && gridAt.r === r && stringEqual(gridAt.key, key) ? heldOverlay?.overlay.part : undefined),
        dirty: (r, key) => {
            const a = actionAt(r, key);
            if (a === undefined) return false;
            // Against what the record held where the drafts began — a row moved under another key against the row it was
            // (east-workspace#1709); an entry no gesture touched is no draft.
            const began = baselineOf(session, a.lg !== undefined ? a.lg.row.id : a.it.row.id);
            if (began === undefined) return false;
            const wire = began.wire;
            const was = a.lg !== undefined ? wire?.lines.find((line) => stringEqual(line.key, a.lg!.key))?.cells.get(key) : wire?.cells.get(key);
            return !cellEqual(was ?? NULL_CELL, a.cell ?? NULL_CELL);
        },
        next: (r, key, c, anchor) => {
            // Over a range down the column, the case on every row of it (T8); else the ring moves to the cell first (P2–P4).
            const rs = actionRows(r, key);
            if (rs.length > 1) { if (!rangeOffer(rs, key).some((o) => stringEqual(o.name, c.name))) return; }
            else ringOn(r, key);
            focusOnPress();
            if (c.kind === "button") takeAction(rs, key, c, null);
            else if (c.kind === "form") openForm(r, key, c, anchor, "next", rs);
            else openOnGrid({ kind: "menu", part: "next", anchor, cases: [c], head: words.m.actionMenuHead(actionHead(r, key)) }, r, rs, key);
        },
        more: (r, key, anchor) => {
            const rs = actionRows(r, key);
            if (rs.length === 1) ringOn(r, key);
            focusOnPress();
            const a = actionAt(r, key);
            if (a === undefined) return;
            const offer = offerOf(a.column, a.cell, () => gateAt(r, key, a.column));
            if (!canTake(offer)) return;
            const first = offer.offered[0];
            const cases = rs.length > 1 ? rangeOffer(rs, key).filter((c) => first === undefined || !stringEqual(c.name, first.name)) : offer.offered.slice(1);
            // Nothing more every row of a range is offered: no Menu, and the footer says why (T8; F12 of the hand retest).
            if (cases.length === 0) {
                if (rs.length > 1) dispatchStore({ t: "patch", patch: { msg: { id: "text", text: words.m.actionRangeNothing() } } });
                return;
            }
            openOnGrid({ kind: "menu", part: "more", anchor, cases, head: words.m.actionMenuHead(actionHead(r, key)) }, r, rs, key);
        },
        preview: (r, key, c) => {
            // The strip previews an action the pointer rests on, after a dwell, and lets it go a grace after it leaves (P8, N5).
            if (previewTimer.current !== undefined) clearTimeout(previewTimer.current);
            previewTimer.current = setTimeout(() => {
                previewTimer.current = undefined;
                setActionPreview(c === undefined ? undefined : { r, key, c });
            }, PREVIEW_MS);
        },
        enter: (r, key) => {
            // ⏎ on an action cell (K2): the offer's first case, its control the anchor — the cell where none is drawn.
            if (!actionWritable(r, key)) return;
            const a = actionAt(r, key);
            if (a === undefined) return;
            const offer = offerOf(a.column, a.cell, canEdit && editingState.available ? () => gateAt(r, key, a.column) : undefined);
            const first = offer.offered[0];
            if (first === undefined || !canTake(offer)) return;
            const c = columns.list.findIndex((col) => stringEqual(col.key, key));
            const cellEl = document.getElementById(`${gridId}-${r}-${c}`);
            const anchor = cellEl?.querySelector<HTMLElement>("[data-slot=actionNext]") ?? cellEl;
            if (anchor === null || anchor === undefined) return;
            actionApi.current?.next(r, key, first, anchor);
        },
        take: (r, key, c, value) => takeAction(actionRows(r, key), key, c, value),
        consequence: (c, value) => {
            const at = heldOverlay?.at;
            if (at === undefined) return "";
            if (at.kind === "grid") return gridAt === undefined ? "" : consequenceAt(gridAt.r, gridAt.key, c, value);
            // A host's rows (B5-4): what it writes on the first of them, as a range's form says it.
            const first = at.ids[0];
            const t = first === undefined ? undefined : targetOf(first, at.key, at.held);
            if (t === undefined) return "";
            try { return words.m.actionSets({ facts: factsOf(t, c, c.encode(value)).facts }); }
            catch { return ""; }
        },
        takeOn: takeAction,
        consequenceAt,
        initial: initialOf,
        close: closeOverlay,
        strip: () => {
            // The strip over an action (R2, R3): the action the pointer rests on, else the ring's action cell.
            if (ui.edit !== null || ui.sugg !== null) return undefined;
            const preview = actionPreview;
            if (preview !== undefined) {
                const a = actionAt(preview.r, preview.key);
                if (a === undefined) return undefined;
                const { c } = preview;
                const name = actionHead(preview.r, preview.key).name;
                let text: string;
                try {
                    text = c.kind === "form" ? words.m.actionOpensForm()
                        : c.kind === "button" ? words.m.actionSets({ facts: actionFacts(preview.r, preview.key, c, c.encode(null)).facts })
                            : words.m.actionPickReason({ facts: [] });
                } catch { text = ""; }
                return { on: true, label: words.m.actionStripLabel({ verb: verbOf(c), name }), chips: [{ key: "v", label: text, on: false, flat: true, title: text }], meta: "", keys: "" };
            }
            const ringMeta = metaAt(ui.sel.r, ui.sel.c);
            if (ui.ringless || ui.selEnd !== null || ringMeta?.kind !== "action") return undefined;
            const a = actionAt(ui.sel.r, ringMeta.key);
            if (a === undefined) return undefined;
            const offer = offerOf(a.column, a.cell, canEdit && editingState.available ? () => gateAt(ui.sel.r, ringMeta.key, a.column) : undefined);
            const text = words.m.actionStripState({
                state: offer.state?.state, summary: ruleText(a.it.row, a.column.summary) ?? "", offers: offer.offered.map(verbOf),
                blocked: offer.blocked, incomplete: offer.incomplete, readOnly: !(actionApi.current?.controls(ui.sel.r, ringMeta.key) ?? false),
            });
            // ⏎ is offered only where it takes something (R3).
            const takes = canTake(offer) && (actionApi.current?.controls(ui.sel.r, ringMeta.key) ?? false);
            return { on: true, label: words.m.actionStripLabel({ verb: undefined, name: actionHead(ui.sel.r, ringMeta.key).name }), chips: [{ key: "v", label: text, on: false, flat: true, title: text }], meta: "", keys: takes ? words.m.actionStripKeys() : "" };
        },
    };
    // The cells look again ONLY when what an offer or cell control reads moves (east-workspace#1946): drafts, record
    // revision (or rows for sibling-dependent `blocked` columns), reactive columns/session, overlay, editability or
    // session availability, phone breakpoint, or day — never on scroll or unrelated segment landings.
    const rowsChange = hasSiblingActions ? rows : rowsRevision;
    useLayoutEffect(() => {
        if (!hasActions) return;
        sheetActionPerfProbe?.bump();
        actionStore.bump();
    }, [hasActions, actionStore, allColumns, session, rowsChange, draftVersion, heldOverlay, gridAt, canEdit, editingState.available, phoneFrame, day]);
    // An overlay whose row went — a narrowing, a new revision — closes; one whose rows moved goes with them. A host's stays
    // with the rows it names, whose take reads them again as they stand (B5-10) — but for an action column gone.
    useEffect(() => {
        if (heldOverlay === undefined) return;
        if (!hasActions) { setHeldOverlay(undefined); return; }
        if (heldOverlay.at.kind === "grid" && (gridAt === undefined || actionApi.current?.offer(gridAt.r, gridAt.key) === undefined)) setHeldOverlay(undefined);
    }, [heldOverlay, gridAt, hasActions, rows, actionApi]);

    // ── Rows a host names by their ids (east-workspace#1915, B5) ─────────
    // A Record's ticked rows: those the grid draws, and those it no longer draws as the host holds them, through the
    // sheet's first action column — on a flat sheet, a grouped sheet's rows being its groups. Every route refuses alike:
    // a row that may not take the case takes nothing, nor do the others, and the footer says which and why.
    const entryColumn = useMemo(() => (group === undefined ? allColumns.list.find((col) => col.kind === "action") : undefined), [group, allColumns]);
    /**
     * What rows are offered now, by their ids (B5-2, B5-6, B5-8): the cases every row that may act is offered, in the
     * column's order, and each row that may not, named as a refusal names it, with why.
     */
    const offerIds = (ids: readonly string[], held: ReadonlyMap<string, EntryVersion> | undefined): SheetEntryOffer => {
        const column = actionColumnOf(entryColumn);
        if (entryColumn === undefined || column === undefined) return NO_OFFER;
        const targets = ids.map((id) => ({ id, t: targetOf(id, entryColumn.key, held) }));
        warmTargets(targets.map(({ t }) => t));
        const cant: { id: string; name: string; why: ActionCant }[] = [];
        let common: readonly ActionCase[] | undefined;
        for (const { id, t } of targets) {
            if (t === undefined) { cant.push({ id, name: nameOf(id, t, held), why: { why: "unread" } }); continue; }
            const standing = standingOf(t);
            if ("cant" in standing) { cant.push({ id, name: nameOf(id, t, held), why: standing.cant }); continue; }
            common = common === undefined ? standing.offered : common.filter((c) => standing.offered.some((o) => stringEqual(o.name, c.name)));
        }
        const shared = common;
        return { cases: shared === undefined ? [] : column.order.filter((c) => shared.some((o) => stringEqual(o.name, c.name))), cant };
    };
    /** A lone row a host names no words for, named as a refusal names it — `Hold · Press 4` (B5-4); several rows: none. */
    const loneName = (targets: readonly { id: string; t: ActionTarget | undefined }[], held: ReadonlyMap<string, EntryVersion> | undefined): string | undefined => {
        const only = targets.length === 1 ? targets[0] : undefined;
        return only === undefined ? undefined : nameOf(only.id, only.t, held);
    };
    /** Take a case on rows by their ids, as one transaction (B5-4), as a cell's take is: a lone row named, where the host gives no words. */
    const takeIds = (ids: readonly string[], held: ReadonlyMap<string, EntryVersion> | undefined, key: string, c: ActionCase, value: unknown, name?: string): boolean => {
        const targets = ids.map((id) => ({ id, t: targetOf(id, key, held) }));
        return takeTargets(targets, held, key, c, value, name ?? loneName(targets, held));
    };
    /**
     * Open a case for rows by their ids, hung from the host's control (B5-3, B5-4): a button's taken at once on every row;
     * a form's fields asked once, headed by the host's words for the rows — a lone row's name where it gives none — its
     * answer taken on every row; a choice's reasons a Menu under the same head. While a row may not take it nothing
     * opens, and the footer says which and why.
     */
    const openIds = (ids: readonly string[], held: ReadonlyMap<string, EntryVersion> | undefined, c: ActionCase, anchor: HTMLElement, name?: string) => {
        const key = entryColumn?.key;
        if (key === undefined || ids.length === 0 || !canEdit || !editingState.available) return;
        const targets = ids.map((id) => ({ id, t: targetOf(id, key, held) }));
        if (!mayTake(targets, held, c)) return;
        const named = name ?? loneName(targets, held);
        if (c.kind === "button") {
            if (takeTargets(targets, held, key, c, null, named)) refocus.current = anchor;
            return;
        }
        const at: RowsAt = { kind: "rows", ids: [...ids], held, name: named, key };
        if (c.kind === "form") formOnRows(at, c, anchor, "next");
        else openOnRows({ kind: "menu", part: "next", anchor, cases: [c], head: words.m.actionMenuHead({ name: named, title: undefined }) }, at);
    };
    // What a host's overlay and its calls reach, as the sheet stands when they are made.
    const rowsNow = useRef({ offer: offerIds, take: takeIds, open: openIds, form: formOnRows });
    rowsNow.current = { offer: offerIds, take: takeIds, open: openIds, form: formOnRows };
    const entryKey = entryColumn?.key;
    const entryHeader = entryColumn?.header;
    const entryActions = useMemo((): SheetEntryActions | undefined => (entryKey === undefined || entryHeader === undefined ? undefined : {
        column: { key: entryKey, header: entryHeader },
        offer: (ids, held) => rowsNow.current.offer(ids, held),
        take: (ids, held, c, value, name) => rowsNow.current.take(ids, held, entryKey, c, value, name),
        open: (ids, held, c, anchor, name) => rowsNow.current.open(ids, held, c, anchor, name),
    }), [entryKey, entryHeader]);
    // The case whose overlay hangs open from a host's control, by its name: the host keeps the control in its place while
    // it does — a toolbar's row folding around it — so the overlay never hangs from a control the row took away.
    const entryHeld = heldOverlay?.at.kind !== "rows" ? undefined
        : heldOverlay.overlay.kind === "form" ? heldOverlay.overlay.case.name : heldOverlay.overlay.cases[0]?.name;

    const onActionTake = useCallback((c: ActionCase, value: unknown) => {
        const now = overlayNow.current;
        if (now === undefined) return;
        const { at } = now.open;
        if (at.kind === "rows") rowsNow.current.take(at.ids, at.held, at.key, c, value, at.name);
        else if (now.grid !== undefined) actionApi.current?.takeOn(now.grid.rs, now.grid.key, c, value);
    }, [actionApi]);
    const onActionForm = useCallback((c: ActionCase) => {
        const now = overlayNow.current;
        if (now === undefined) return;
        const { overlay, at } = now.open;
        // A form run from the Menu opens in its place, hung from the control that opened the Menu (M8).
        if (at.kind === "rows") rowsNow.current.form(at, c, overlay.anchor, overlay.part);
        else if (now.grid !== undefined) actionApiOpenForm.current(now.grid.r, now.grid.key, c, overlay.anchor, overlay.part, now.grid.rs);
    }, []);
    const actionApiOpenForm = useRef(openForm);
    actionApiOpenForm.current = openForm;
    const onActionClose = useCallback(() => actionApi.current?.close(), [actionApi]);
    // A Menu item the pointer rests on is previewed as a control is (P9) — a cell's: a host's rows have no strip of theirs.
    const onMenuPreview = useCallback((c: ActionCase | undefined) => {
        const grid = overlayNow.current?.grid;
        if (grid !== undefined) actionApi.current?.preview(grid.r, grid.key, c);
    }, [actionApi]);
    const actionConsequence = useCallback((c: ActionCase, value: unknown) => actionApi.current?.consequence(c, value) ?? "", [actionApi]);
    // A form is its rows' while it is open — what is typed in it stays as the rows move.
    const actionOverlayNode = actionOverlay === undefined || heldOverlay === undefined ? null
        : actionOverlay.kind === "menu"
            ? <ActionMenu state={actionOverlay} registers={registers} onTake={onActionTake} onForm={onActionForm} onClose={onActionClose} onPreview={onMenuPreview} />
            : <ActionForm key={formKeyOf(heldOverlay.at, actionOverlay.case)} state={actionOverlay} registers={registers}
                consequence={actionConsequence} onTake={onActionTake} onClose={onActionClose} />;
    const rowActions = hasActions ? actionHost : undefined;
    // The ring's row in a phone's bottom container: where it stands among the rows now. In the render the rows move
    // under it — a window landing above, another session's row — the machine has not followed them yet, and its place
    // names whatever row stands there now: the container would draw that row for a render, and the editor open on the
    // ring's would go and come back without what was typed in it. It is followed here as the machine will follow it: a
    // row that left keeps its place, as the ring does.
    const seen = seenRows.current;
    const ringR = (seen.source === sourceRows ? undefined : followRows(seen.slots, rowSpaceSlots)(ui.sel.r)) ?? ui.sel.r;
    // A phone's action bar (#1479; `Mobile Sheet Spec.md` SH9, R3): the ring's Action cell's actions in the docked strip's
    // place, opened by a tap on that cell — never on a row's other cells — and ⌄ closed until the ring moves to another
    // cell: the ring's row and column by their identities, which the rows moving under it never changes.
    const ringColumn = columns.list[ui.sel.c];
    const ringId = idAt(ringR);
    const ringAt = ringId === undefined || ringColumn === undefined ? undefined : { id: ringId, key: ringColumn.key };
    const barClosed = barClosedAt !== undefined && ringAt !== undefined && stringEqual(barClosedAt.id, ringAt.id) && stringEqual(barClosedAt.key, ringAt.key);
    const barKey = phoneFrame && !ui.ringless && ui.selEnd === null && ringColumn?.kind === "action" && !barClosed ? ringColumn.key : undefined;
    const barRow = barKey !== undefined ? actionAt(ringR, barKey) : undefined;
    // The bar's head names the step's group too — `WO-1042 · step 20` — as nothing else on a phone's screen may (X5; F17 of the hand test).
    const barHeadOf = (r: number, key: string) => {
        const head = actionHead(r, key);
        const lg = actionAt(r, key)?.lg;
        return lg === undefined || head.name === undefined ? head : { ...head, name: `${rowKeys.drawnOfText(lg.row.id)} · ${head.name}` };
    };
    const barHead = barKey !== undefined && barRow !== undefined ? barHeadOf(ringR, barKey) : undefined;
    // The inspector's action field (#1478): the same host and the same command as the grid's.
    const panelApi = useMemo<ActionPanelApi>(() => ({
        take: (r, key, c, value) => actionApi.current?.take(r, key, c, value) ?? false,
        consequence: (r, key, c, value) => actionApi.current?.consequenceAt(r, key, c, value) ?? "",
        initial: (r, key, c) => actionApi.current?.initial(r, key, c),
    }), [actionApi]);
    const drawAction = useCallback((r: number, key: string): ReactNode => {
        const it = rowAt(r);
        const meta = allColumns.byKey.get(key);
        const column = actionColumnOf(meta);
        if (it === undefined || it.kind !== "real" || column === undefined) return null;
        const summary = it.row.cells.get(column.summary);
        return <ActionPanel host={actionHost} api={panelApi} r={r} columnKey={key} column={column} cell={it.row.cells.get(key)}
            summary={summary?.type === "String" ? summary.value : ""} registers={registers}
            writable={meta !== undefined && cellWritable(meta, it.row.cells) && rowLockReason(it.row) === undefined && rowLockReason(it.group?.row) === undefined} />;
    }, [rowAt, allColumns, actionHost, panelApi, registers]);
    const actionBar = barKey === undefined || barRow === undefined || barHead === undefined ? undefined
        : <ActionBar key={barRow.lg !== undefined ? lineId(barRow.lg.row.id, barRow.lg.key) : barRow.it.row.id} host={actionHost} api={panelApi} r={ringR} columnKey={barKey}
            name={barHead.name} title={barHead.title} registers={registers} writable={actionWritable(ringR, barKey)}
            summary={ruleText(barRow.it.row, barRow.column.summary) ?? ""} onClose={() => setBarClosedAt(ringAt)} />;
    // A phone's cell editor (`Mobile Sheet Spec.md` SH10, R9): the ring's cell of every other kind edits in the same
    // bottom container — the inspector's form at touch size, its field alone, the frame's — opened by a press on the cell
    // and ⌄ closed as the bar is. A cell that takes no edit opens nothing (SH10.2), a locked one too (#1560); a sheet read only opens nothing; nor,
    // on a host's grid, does a cell that steps in place or opens where the host edits it (#1536): the press takes it there.
    const hostEditor = host.cellEditor;
    // Its eyebrow names the row as the action bar's does — its action column's name and title — where it has one.
    const rowActionName = (r: number): string | undefined => {
        const key = allColumns.list.find((col) => col.kind === "action")?.key;
        if (key === undefined || actionAt(r, key) === undefined) return undefined;
        const head = actionHead(r, key);
        const named = [head.name, head.title].filter((t): t is string => t !== undefined && t !== "");
        return named.length === 0 ? undefined : named.join(" · ");
    };
    const ringC = ui.sel.c;
    const ringMeta = metaAt(ringR, ringC);
    const ringRow = rowAt(ringR);
    const cellEditor = !phoneFrame || hostEditor === undefined || ui.ringless || ui.selEnd !== null || barClosed || readOnly || ringMeta === undefined
        || !writableAt(ringR, ringC) || ringMeta.kind === "action" || ringMeta.kind === "stamped" || (hostGrid !== undefined && (stepsInPlace(ringMeta) || editsOutOfPlace(ringMeta, hostGrid)))
        || (ringRow?.kind !== "real" && ringRow?.kind !== "group") || ringAt === undefined ? undefined
        : hostEditor({ r: ringR, id: ringAt.id, columnKey: ringMeta.key, band: ringRow.kind === "group", name: rowActionName(ringR), onClose: () => setBarClosedAt(ringAt) });
    return { actionBar, actionOverlayNode, cellEditor, drawAction, entryActions, entryHeld, rowActions };
}

/** What {@link useSheetActions} gives the parts after it. */
export type SheetActions = ReturnType<typeof useSheetActions>;
