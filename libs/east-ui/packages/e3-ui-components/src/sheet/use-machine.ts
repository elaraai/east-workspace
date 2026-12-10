/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What the state machine may ask of the sheet as it stands (`SheetMachineCtx`), its dispatch, and what it hears of the
 * sheet moving under it: the rows changing, the narrowing changing, the view the sheet opens on, and the folds it keeps.
 *
 * @packageDocumentation
 */

import { useCallback, useEffect, useMemo, useRef, type RefObject } from "react";
import { StringType, equalFor, fromEastTypeValue, variant } from "@elaraai/east";
import type { RowsViewport } from "@elaraai/east-ui-components/internal";
import { TITLE_KEY, driverKeyOf, isLooseRow, isRowSpace, lineId } from "./model.js";
import { clearNarrowing, narrowingEqual } from "./view-state.js";
import { sameFolds } from "./persisted.js";
import { candidateAt, candidateList } from "./candidates.js";
import { editText, parseCell } from "./parse/index.js";
import type { SheetEvent, SheetMachineCtx } from "./sheet-state.js";
import { controlOf, editsOutOfPlace, keyedCell, stepCell, stepsInPlace } from "./steps.js";
import { NULL_CELL } from "./model.js";
import { seedCaseValue, variantCaseOf, variantKindOf } from "./variant.js";
import type { SheetSavedView, SheetNarrowing, SheetRootValue, SheetRowValue } from "./values.js";
import type { SheetDecode } from "./use-decode.js";
import type { SheetSession } from "./use-session.js";
import type { SheetBody } from "./use-body.js";
import { followRows, rekeyedSlots, type RowSlot, slotOf } from "./items.js";

const stringEqual = equalFor(StringType);

/**
 * The machine's East values, by their types' names: a value's inferred type carries East's variant brand, which the
 * declaration build cannot name (TS4058).
 */
interface SheetMachineValues {
    readonly emptyNarrowing: SheetNarrowing | undefined;
    readonly expectedNarrowing: RefObject<SheetNarrowing | undefined>;
    readonly seenRows: RefObject<{ source: readonly SheetRowValue[]; slots: (RowSlot | undefined)[] }>;
}

/**
 * Builds the machine's view of the sheet and follows the sheet as it moves (see the module docs).
 *
 * @param value - The Sheet root value
 * @param sheetDecode - The decoded columns, layout, callbacks, narrowing and row source
 * @param sheetSession - The store, the lens, the paging, the session and the rows
 * @param sheetBody - The body, the row space and the cells at each place
 * @returns The machine's context, its dispatch and the refs it is read through
 */
export function useSheetMachine(value: SheetRootValue, sheetDecode: SheetDecode, sheetSession: SheetSession,
    sheetBody: SheetBody) {
    const {
        activeView, canInsertRows, columns, declaredNoun, driverColumn, group, hostGrid, narrowing, pagedSource,
        phoneFrame, readOnly, registers, rowPx, views, viewsRef, words,
    } = sheetDecode;
    const {
        canEdit, changesOf, dispatchStore, editingState, exhausted, lens, lensDrawn, paging, persist, persistedRef, restored, rows,
        sourceRows, ui,
    } = sheetSession;
    const {
        body, candidateCtxFor, cellAt, colCount, idAt, lensEnds, levelAt, linkCtxFor, memberAt, metaAt, parseCtxFor,
        rowAt, rowCount, rowOf, rowSpace, wireContextFor, writableAt,
    } = sheetBody;
    // The whole-sheet narrowing, and whether the active tab has drifted from its view (B§8).
    const emptyNarrowing = useMemo(() => (narrowing !== undefined ? clearNarrowing(narrowing) : undefined), [narrowing]);
    const activeViewValue = useMemo(() => (ui.tabs.active === null ? undefined : views.find((v) => v.id === ui.tabs.active)), [views, ui.tabs.active]);
    const dirty = activeViewValue !== undefined && narrowing !== undefined && !narrowingEqual(activeViewValue.narrowing, narrowing);

    // What moves a page (#860): the rows the frame shows — less one, so a
    // page keeps a row of context. Unmeasured (a frame not laid out), the
    // machine's default. The frame is the one the rows report (`viewport`,
    // kept in `use-scroll.tsx`), read when the key comes.
    const viewportRef = useRef<RowsViewport | null>(null);
    const pageRows = useCallback((): number => {
        const frame = viewportRef.current;
        const px = frame === null ? 0 : frame.frame.clientHeight;
        return px > 0 ? Math.max(1, Math.floor(px / rowPx) - 1) : 10;
    }, [rowPx]);
    const pagedHead = paging.head;
    const pagedTail = paging.tail;
    const jumpToElement = paging.jumpToElement;
    // The jump in charge of the rows drawn: the lens's under the lens (#1349), else the pages'.
    const lensJumpTo = lens.jumpToElement;
    const lensClearJump = lens.clearJump;
    const jumpTo = lensDrawn ? lensJumpTo : jumpToElement;
    const clearJump = lensDrawn ? lensClearJump : paging.clearJump;
    // Whether the grid draws a stand-in for columns its host folded away (east-workspace#1844).
    const folded = useMemo(() => columns.list.some((m) => m.fold !== undefined), [columns]);
    const ctx = useMemo<SheetMachineCtx>(() => ({
        rowCount,
        colCount,
        lensActive: lensDrawn,
        grouped: group !== undefined,
        // Group insertion uses explicit controls; keyboard padding is flat-only. A host's grid draws no padding and adds
        // rows its own way (the Record's Add): ↓ on its last row stays there.
        canAppend: exhausted && canInsertRows && editingState.available && group === undefined && hostGrid === undefined,
        // A read-only sheet's: a run of the optimiser, or rows standing in, holds edits back for a while, and leaves the
        // keys the sheet's.
        writable: !readOnly,
        // A paged sheet's ends (#860): an unloaded run past the row space is a band — under the lens, a stretch it has not
        // read past the rows it draws (#1349).
        edges: pagedSource === undefined ? undefined
            : lensEnds !== undefined ? { atStart: lensEnds.before === undefined, atEnd: lensEnds.after === undefined }
                : { atStart: pagedHead === undefined, atEnd: pagedTail === undefined },
        pageRows,
        editableAt: (r, c) => {
            if (!canEdit || !editingState.available) return false;
            const it = rowAt(r);
            if (it === undefined || !isRowSpace(it)) return false;
            const meta = metaAt(r, c);
            if (meta === undefined) return false;
            if (it.kind === "blank" && !canInsertRows) return false;
            // An action column is written by its actions alone (T7): typed into, pasted over and cleared never. A locked
            // cell takes no gesture at all (#1560).
            if (!writableAt(r, c) || meta.kind === "stamped" || meta.kind === "action") return false;
            // A cell that steps in place or is a variant control on an owned row takes no gesture (T9 / east-workspace#1955).
            if (hostGrid !== undefined && (stepsInPlace(meta) || meta.kind === "variant") && (it.kind === "real" || it.kind === "group") && it.row.owned) return false;
            return true;
        },
        kindAt: (r, c) => metaAt(r, c)?.kind ?? "text",
        // A host's grid (#1531): its cycles, toggles and booleans step in place, its titles open where the host edits
        // them — in their cells, for a host that opens them nowhere — and its strip shows the cell under the pointer.
        stepAt: hostGrid === undefined ? undefined : (r, c, step) => stepCell(metaAt(r, c), cellAt(r, c), registers, step),
        stepsAt: hostGrid === undefined ? undefined : (r, c) => stepsInPlace(metaAt(r, c)),
        keyAt: hostGrid === undefined ? undefined : (r, c, key) => keyedCell(metaAt(r, c), key, registers),
        inlineVariant: !phoneFrame,
        variantFormAt: (r, c) => {
            const meta = metaAt(r, c);
            const kind = variantKindOf(meta);
            const cell = cellAt(r, c);
            if (kind === undefined || cell?.type !== "Variant") return false;
            return variantCaseOf(kind, cell.value.tag)?.subcell.type === "form";
        },
        stepVariantSubcell: (r, c, dir) => {
            const meta = metaAt(r, c);
            const kind = variantKindOf(meta);
            const cell = cellAt(r, c);
            if (kind === undefined || cell?.type !== "Variant") return undefined;
            const active = variantCaseOf(kind, cell.value.tag);
            if (active === undefined) return undefined;
            const sub = active.subcell;
            if (sub.type === "boolean" || sub.type === "toggle") {
                const cur = cell.value.value.type === "Boolean" && cell.value.value.value;
                return variant("Variant", { tag: active.case, value: variant("Boolean", !cur) });
            }
            if (sub.type === "cycle") {
                const members = registers.byName.get(sub.value.register) ?? [];
                if (members.length === 0) return undefined;
                const curKey = cell.value.value.type === "String" ? cell.value.value.value : "";
                const at = members.findIndex((m) => stringEqual(m.key, curKey));
                const nextIdx = at < 0 ? (dir > 0 ? 0 : members.length - 1) : (at + dir + members.length) % members.length;
                return variant("Variant", { tag: active.case, value: variant("String", members[nextIdx]!.key) });
            }
            return undefined;
        },
        stepVariantCase: (r, c, dir) => {
            const meta = metaAt(r, c);
            const kind = variantKindOf(meta);
            if (kind === undefined) return undefined;
            const tags: (string | undefined)[] = kind.optional ? [undefined, ...kind.cases.map((cs) => cs.case)] : kind.cases.map((cs) => cs.case);
            if (tags.length === 0) return undefined;
            const cell = cellAt(r, c);
            const curTag = cell?.type === "Variant" ? cell.value.tag : undefined;
            const at = tags.findIndex((t) => (t !== undefined && curTag !== undefined ? stringEqual(t, curTag) : t === curTag));
            const nextTag = tags[(at < 0 ? 0 : at + dir + tags.length) % tags.length];
            if (nextTag === undefined) return NULL_CELL;
            const nextCase = variantCaseOf(kind, nextTag);
            if (nextCase === undefined) return NULL_CELL;
            return variant("Variant", { tag: nextTag, value: seedCaseValue(nextCase, wireContextFor(r)) });
        },
        // A cell's control (east-workspace#1915) — a button's, read from its row's rule cells: none on a row added here and
        // never saved, nor on a band's or a blank's cell.
        controlAt: (r, c) => {
            const it = rowAt(r);
            if (it === undefined || it.kind !== "real") return undefined;
            return controlOf(metaAt(r, c), it.row.cells, changesOf(it.row.id, it.row)?.added === true);
        },
        opensAt: hostGrid === undefined ? undefined : (r, c) => editsOutOfPlace(metaAt(r, c), hostGrid),
        // A fold's stand-in (east-workspace#1844): ⏎, F2 or a double press asks the host for the columns behind it.
        standsAt: folded ? (r, c) => metaAt(r, c)?.fold !== undefined : undefined,
        previewsHover: hostGrid !== undefined,
        parse: (r, c, text) => {
            const meta = metaAt(r, c);
            if (meta === undefined) return { kind: "unrecognised" };
            return parseCell(meta, text, parseCtxFor(r, meta));
        },
        candidates: (r, c, text) => {
            const meta = metaAt(r, c);
            return meta === undefined ? [] : candidateList(meta, text, candidateCtxFor(r));
        },
        candidateAt: (r, c, text, hi) => {
            const meta = metaAt(r, c);
            return meta === undefined ? undefined : candidateAt(meta, text, hi, candidateCtxFor(r));
        },
        editTextAt: (r, c) => {
            const meta = metaAt(r, c);
            return meta === undefined ? "" : editText(cellAt(r, c), meta, words, levelAt(r, meta), memberAt(r, c));
        },
        memberAt: (r, c) => memberAt(r, c)?.key,
        // A band's cells are never link cells, whatever column they sit under.
        linkAt: (r, c) => { const k = rowAt(r)?.kind; return k === "group" ? undefined : linkCtxFor(r, c); },
        rowOf,
        idAt,
        columnOf: (key) => { const c = columns.list.findIndex((m) => m.key === key); return c < 0 ? undefined : c; },
        driverKeyAt: (r) => { const it = rowAt(r); return driverKeyOf(it !== undefined && it.kind === "real" ? it.row : undefined, driverColumn); },
        driverColumn,
        numberAt: (r) => {
            const it = rowAt(r);
            if (it === undefined || !isRowSpace(it)) return r + 1;
            if ((it.kind === "real" || it.kind === "blank") && it.group !== undefined) return it.group.number;
            return it.kind === "real" || it.kind === "blank" ? it.position + 1 : r + 1;
        },
        // A row as the messages name it — worded when they show (#861); a row its host names, by its name
        // (east-workspace#1915): a Record's by its title.
        rowRefAt: (r) => {
            const it = rowAt(r);
            const lg = it !== undefined && (it.kind === "real" || it.kind === "blank") ? it.group : undefined;
            if (lg === undefined) {
                const name = it?.kind === "real" ? hostGrid?.name?.(it.row, columns) : undefined;
                return { line: false, number: it !== undefined && (it.kind === "real" || it.kind === "blank") ? it.position + 1 : r + 1, name };
            }
            const title = lg.row.cells.get(TITLE_KEY);
            return { line: true, number: lg.number, title: title !== undefined && title.type === "String" && title.value !== "" ? title.value : undefined, noun: declaredNoun?.singular };
        },
        viewName: (seq) => words.m.viewName({ seq: String(seq) }),
        views,
        narrowing,
        emptyNarrowing,
        dirty,
        rowKindAt: (r) => {
            const it = rowAt(r);
            if (it === undefined) return undefined;
            switch (it.kind) {
                case "real": return "row";
                case "blank": return "blank";
                case "group": return "group";
                default: return undefined;
            }
        },
        groupAt: (r) => {
            const it = rowAt(r);
            if (it === undefined || it.kind !== "group") return undefined;
            let r0: number | undefined;
            let r1: number | undefined;
            for (let k = r + 1; k < rowCount; k++) {
                const x = rowAt(k);
                if (x === undefined || x.kind !== "real" || x.group?.row.id !== it.row.id) break;
                r0 ??= k;
                r1 = k;
            }
            return { id: it.row.id, folded: it.folded, lines: r0 !== undefined && r1 !== undefined ? { r0, r1 } : undefined };
        },
        spanAt: (r, c) => {
            if (group === undefined) return undefined;
            const k = rowAt(r)?.kind;
            return k === "group" && c < group.titleSpan ? { c0: 0, c1: group.titleSpan - 1 } : undefined;
        },
        // Every group the sheet holds — under the lens, those it draws (#1349): what fold-all folds — never a loose row (#846).
        groupIds: group !== undefined ? rows.filter((row) => !isLooseRow(row)).map((row) => row.id) : undefined,
        looseAt: (r) => { const it = rowAt(r); return it !== undefined && it.kind === "real" && it.loose !== undefined; },
        // The host's word only: a message words a missing one when it shows (#861).
        groupNoun: declaredNoun,
        // A line's sub rows: whether they show is read off the body.
        lineSubRowsAt: (r) => {
            const bi = rowSpace.bodyIndexOf[r];
            const it = bi !== undefined ? body[bi] : undefined;
            if (it === undefined || it.kind !== "real" || it.group === undefined) return undefined;
            const g = it.group.row;
            const count = g.lines[it.group.index]?.subRows.length ?? 0;
            if (count === 0) return undefined;
            const next = body[bi! + 1];
            return {
                id: it.row.id, count,
                open: next !== undefined && next.kind === "subRow" && next.lineId === it.row.id,
                group: g.lines.filter((l) => l.subRows.length > 0).map((l) => lineId(g.id, l.key)),
            };
        },
    }), [rowCount, colCount, lensDrawn, exhausted, canEdit, canInsertRows, editingState.available, readOnly, group, declaredNoun, columns, rows, rowAt, metaAt, parseCtxFor, candidateCtxFor, cellAt, levelAt, memberAt, words, linkCtxFor, rowOf, idAt, driverColumn, views, narrowing, emptyNarrowing, dirty, rowSpace, body, pagedSource, pagedHead, pagedTail, lensEnds, pageRows, hostGrid, phoneFrame, registers, wireContextFor, writableAt, folded, changesOf]);
    const ctxRef = useRef(ctx);
    ctxRef.current = ctx;
    const uiRef = useRef(ui);
    uiRef.current = ui;
    // The last effect batch the drain has run (`use-effects.ts`): each event carries it, and the store lets those go.
    const drainedFx = useRef(0);
    const dispatch = useCallback((e: SheetEvent) => dispatchStore({ t: "event", e, ctx: ctxRef.current, drained: drainedFx.current }), [dispatchStore]);

    // The columns the grid draws changed underneath — a phone's frame putting
    // the column it pins first, or back in its place; a column hidden or
    // shown; columns folded away behind a stand-in, or back from behind it
    // (east-workspace#1844): the ring, a range, the editor, the hover and
    // the armed fill follow their COLUMNS, by their keys — an editor left at
    // its index would write what was typed into the column now there. A
    // column folded away is stood for by its stand-in, and a stand-in
    // unfolded by the first of its columns: the ring goes there. They follow
    // before the rows are clamped below, which would otherwise drop an editor
    // past the last column where its own column still stands.
    const seenColumns = useRef(columns);
    useEffect(() => {
        const before = seenColumns.current;
        seenColumns.current = columns;
        if (before === columns) return;
        const at = new Map(columns.list.map((m, c) => [m.key, c] as const));
        if (before.list.length === columns.list.length && before.list.every((m, c) => at.get(m.key) === c)) return;
        // Where each column now behind a stand-in is stood for.
        const behind = new Map<string, number>();
        columns.list.forEach((m, c) => { for (const held of m.fold?.columns ?? []) behind.set(held.key, c); });
        dispatch({
            t: "columns.changed",
            moved: (c) => { const key = before.list[c]?.key; return key === undefined ? null : at.get(key) ?? null; },
            stood: (c) => {
                const meta = before.list[c];
                if (meta === undefined) return null;
                const standIn = behind.get(meta.key);
                if (standIn !== undefined) return standIn;
                // A stand-in unfolded: the first of its columns the grid now draws.
                for (const held of meta.fold?.columns ?? []) { const now = at.get(held.key); if (now !== undefined) return now; }
                return null;
            },
        });
    }, [columns, dispatch]);

    // The rows changed underneath: clamp the ring, drop a suggestion whose
    // anchor went. Source rows that moved under them — a window landing above
    // the ring, a failed one landing after a Retry, a new revision, the
    // host's write-back — shift the rows after: the ring, a range and an open
    // editor follow their ROWS, not the indices they had (#854), and an
    // editor whose row left closes (#877). Only a move of the SOURCE's rows
    // is followed: the sheet's own writes put the ring where the new rows
    // have it — but for a gesture that put rows under other keys, where the
    // app builds a row's key from the row (`rowKey`): the rows stand in key
    // order, so it moved them, and a place on a row follows it to the key it
    // stands under now. A padding row's place stays the gesture's to set. A
    // press in hand, and the ring a press placed as it committed the open
    // editor, follow their rows by identity whoever moved them, the sheet's
    // own writes too (east-workspace#1727's review).
    const rowSpaceSlots = useMemo(() => rowSpace.bodyIndexOf.map((bi) => slotOf(body[bi]!)), [rowSpace, body]);
    const seenRows = useRef({ source: sourceRows, slots: rowSpaceSlots });
    const keyMoves = editingState.moved;
    const seenKeyMoves = useRef(keyMoves);
    // A press that commits the open editor (east-workspace#1727's review) puts the ring on the row it pressed, which the
    // commit's rows move — a new line above it, a row moved in key order: the effect runner's write says so
    // (`followRing`), and the ring follows its row by identity from the layout it was pressed in, the rows as this effect
    // last saw them. Each batch of effects starts with it off, so a commit that moved no row leaves it to none after.
    const ringFollowsFrom = useRef<readonly (RowSlot | undefined)[] | undefined>(undefined);
    const followRing = useCallback((on: boolean) => { ringFollowsFrom.current = on ? seenRows.current.slots : undefined; }, []);
    useEffect(() => {
        const seen = seenRows.current;
        seenRows.current = { source: sourceRows, slots: rowSpaceSlots };
        const rekeyed = seenKeyMoves.current !== keyMoves;
        seenKeyMoves.current = keyMoves;
        const moved = seen.source !== sourceRows ? followRows(seen.slots, rowSpaceSlots)
            : rekeyed ? followRows(rekeyedSlots(seen.slots, keyMoves), rowSpaceSlots)
            : undefined;
        // Each row by its identity alone, whoever moved it — the sheet's own writes too: what a press in hand follows,
        // and the ring a press placed, from the layout it was placed in.
        const followed = moved ?? followRows(seen.slots, rowSpaceSlots);
        const ring = ringFollowsFrom.current !== undefined && ringFollowsFrom.current === seen.slots;
        if (seen.slots !== rowSpaceSlots) ringFollowsFrom.current = undefined;
        dispatch({ t: "rows.changed", moved, followed, ring });
    }, [rows, rowCount, colCount, sourceRows, rowSpaceSlots, dispatch, keyMoves]);

    // The slice's narrowing changed underneath the sheet (a keystroke in the
    // search, a filter): the ring returns to the top — unless the sheet wrote
    // that narrowing itself (a tab switch, a revert), which places the ring
    // itself.
    const expectedNarrowing = useRef<SheetSavedView["narrowing"] | undefined>(undefined);
    const seenNarrowing = useRef(narrowing);
    useEffect(() => {
        const prev = seenNarrowing.current;
        seenNarrowing.current = narrowing;
        if (narrowing === undefined || prev === undefined) return;
        if (narrowingEqual(prev, narrowing)) return;
        const expected = expectedNarrowing.current;
        expectedNarrowing.current = undefined;
        if (expected !== undefined && narrowingEqual(expected, narrowing)) return;
        dispatch({ t: "narrowing.changed" });
    }, [narrowing, dispatch]);

    // A row's id is its key's `.east` text, but a String key's id is the String itself, which a seek takes quoted.
    const keyIsText = useMemo(() => value.editing.keyType.type !== "some" || fromEastTypeValue(value.editing.keyType.value).type === "String", [value.editing.keyType]);

    // The initial view opens on mount — with the folds the last session left
    // on it, when it left them there (#857); a host that moves `activeView`
    // later is followed.
    const openedView = useRef<string | undefined>(undefined);
    useEffect(() => {
        if (activeView === undefined || activeView === openedView.current) return;
        const first = openedView.current === undefined;
        openedView.current = activeView;
        if (!viewsRef.current.some((v) => v.id === activeView)) return;
        const left = first && restored.view === activeView ? { folds: new Map(restored.folds) } : {};
        dispatch({ t: "tab.open", id: activeView, ...left });
    }, [activeView, dispatch, restored, viewsRef]);
    // The folds persist with the tab they are on (#857).
    useEffect(() => {
        const p = persistedRef.current;
        if (sameFolds(p, ui.tabs.active, ui.folds)) return;
        persist({ ...p, view: ui.tabs.active, folds: [...ui.folds] });
    }, [ui.folds, ui.tabs.active, persist, persistedRef]);
    const named: SheetMachineValues = { emptyNarrowing, expectedNarrowing, seenRows };
    return {
        clearJump, ctx, ctxRef, dirty, dispatch, drainedFx, followRing, jumpTo, jumpToElement, keyIsText, lensJumpTo, rowSpaceSlots, uiRef,
        viewportRef, ...named,
    };
}

/** What {@link useSheetMachine} gives the parts after it. */
export type SheetMachine = ReturnType<typeof useSheetMachine>;
