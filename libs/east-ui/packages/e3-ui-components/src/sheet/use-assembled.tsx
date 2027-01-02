/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The parts as the frame places them (SB4): the optimiser's parts, the toolbar's items, what a host's chrome counts, the
 * root's facts, the footer and the history; and the grid — the header with its sticky copies, the rows, a host's empty
 * state, the strip or a phone's bottom container, and the action overlay — or, where the source failed before any row
 * landed, why.
 *
 * @packageDocumentation
 */

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type RefObject } from "react";
import { Box } from "@chakra-ui/react";
import { optimiseMessages, historyToolbarItem } from "@elaraai/east-ui-components";
import { VirtualRows, useSlotClass } from "@elaraai/east-ui-components/internal";
import { BOTTOM_PAD_PX, stickyRows, type SheetBodyItem, type SheetColumnIndex, type SheetColumnMeta, type SheetGroupIndex, type SheetRegisterIndex } from "./model.js";
import { clearNarrowing, clearSearch, narrowingEqual, narrowingQuery, writeNarrowing } from "./view-state.js";
import { none, some, variant, type option } from "@elaraai/east";
import { optimiseLandedCounts } from "../shared/func/optimise-diff.js";
import { useOptimiseParts } from "../shared/func/optimise-parts.js";
import type { KindKeys } from "../shared/schedule/kind-keys.js";
import { optimiseSlice } from "../shared/func/optimise-slice.js";
import { liftDraft, normalizeDraft } from "./draft-values.js";
import { landSheetOptimise, sheetOptimisePeriod, sheetOptimiseRequest, type SheetOptimiseRequest } from "./optimise.js";
import type { EntryVersion } from "./transactions.js";
import { noticeText } from "./words.js";
import { noticeRefuses } from "./refusal.js";
import { editUnchanged } from "./sheet-state.js";
import { SheetInsertLayer, SheetInsertStrip } from "./Insertion.js";
import { SheetHeader } from "./Header.js";
import { SheetRow, SheetGroupRow, SheetRetry, type SheetRowAction } from "./Rows.js";
import type { LinkCellContext } from "./cells/Cell.js";
import type { DraftPresentation } from "./draft-state.js";
import type { SheetRowDrop } from "./drop.js";
import type { SheetMembership } from "./membership.js";
import type { SheetNounValue, SheetRootValue, SheetRowValue } from "./values.js";
import { SheetPager, useWindowFirst } from "./Pager.js";
import { SheetStrip } from "./Strip.js";
import { layerCounts } from "./local-rows.js";
import { outOfSightOf } from "./places.js";
import type { SheetFooterProps } from "./Footer.js";
import { sheetToolbarRow, useSheetToolbarPartsFor } from "./Toolbar.js";
import { PHONE_PIN_PX, type SheetDecode } from "./use-decode.js";
import type { SheetSession } from "./use-session.js";
import type { SheetBody } from "./use-body.js";
import type { SheetMachine } from "./use-machine.js";
import type { SheetEffects } from "./use-effects.js";
import type { SheetGestures } from "./use-gestures.js";
import type { SheetInput } from "./use-input.js";
import type { SheetOpenEditor } from "./use-open-editor.js";
import type { SheetReading } from "./use-reading.js";
import type { SheetJumps } from "./use-jumps.js";
import type { SheetViewTabs } from "./use-view-tabs.js";
import type { SheetRing } from "./use-ring.js";
import type { SheetScroll } from "./use-scroll.js";
import type { SheetRowParts } from "./use-row-parts.js";
import type { SheetActions } from "./use-actions.js";
import type { SheetRowColors } from "./use-colors.js";
import type { SheetRows } from "./use-rows.js";
import type { SheetInspector } from "./use-inspector.js";
import type { SheetDrops } from "./use-drops.js";
import type { SheetEntries, SheetHistory, SheetOptimiseParts, SheetParts, SheetRootFacts } from "./parts.js";
import { anchorBodyIndex, dropText, mountedBoxes } from "./items.js";

interface SheetStickyCopiesProps {
    pinnedFrame: HTMLElement | null;
    headerRef: RefObject<HTMLDivElement | null>;
    body: readonly SheetBodyItem[];
    rowOf: readonly number[];
    memberships: readonly (SheetMembership | undefined)[];
    group: SheetGroupIndex;
    sourceId: string;
    rowKeys: KindKeys;
    styles: Record<string, Record<string, unknown>>;
    columns: SheetColumnIndex;
    registers: SheetRegisterIndex;
    driverColumn: string | undefined;
    gridTemplate: string;
    bandPx: number;
    rowPx: number;
    draftOf: (id: string, child?: string) => DraftPresentation;
    onRowDiscard: (id: string, child?: string) => void;
    bandMixed: (r: number, picked: boolean) => boolean;
    linkCellCtx: (row: SheetRowValue | undefined, meta: SheetColumnMeta) => LinkCellContext | undefined;
    onCellDown: (r: number, c: number, e: MouseEvent) => void;
    onCellDouble: (r: number, c: number) => void;
    onCellEnter: (r: number, c: number) => void;
    onRowPick: (r: number, e: MouseEvent) => void;
    onFold: (r: number, all?: boolean) => void;
    onTake: (key: string) => void;
    onFillRow: () => void;
    onSubRows: (r: number, all: boolean) => void;
    revealLine: (at: number, all: boolean) => void;
    noun: SheetNounValue | undefined;
    dropOn: boolean;
    rowDrop: SheetRowDrop | undefined;
    folded: boolean;
    foldedInserts: ((r: number) => readonly SheetRowAction[]) | undefined;
    colors: SheetRowColors;
}

/**
 * The sticky group band and sticky open line laid under the pinned header on a
 * grouped sheet (G1, east-workspace#1946): owns its scroll listener and state
 * locally so scrolling past group bands re-renders only the sticky copy, never
 * `useSheet`, the lens, or the toolbar.
 */
const SheetStickyCopies = memo(function SheetStickyCopies(props: SheetStickyCopiesProps) {
    const {
        pinnedFrame, headerRef, body, rowOf, memberships, group, sourceId, rowKeys, styles, columns, registers, driverColumn, gridTemplate,
        bandPx, rowPx, draftOf, onRowDiscard, bandMixed, linkCellCtx, onCellDown, onCellDouble, onCellEnter, onRowPick,
        onFold, onTake, onFillRow, onSubRows, revealLine, noun, dropOn, rowDrop, folded, foldedInserts, colors,
    } = props;
    // The copies lie over the rows they stick above, which a copy the legend dims would show through.
    const copyClass = useSlotClass()(styles.stickyCopy);
    const stickyLineRef = useRef<HTMLDivElement | null>(null);
    const stickyLineTop = useRef(0);
    const [stickyAt, setStickyAt] = useState<number | undefined>(undefined);
    const [stickyLineAt, setStickyLineAt] = useState<number | undefined>(undefined);
    useEffect(() => {
        const el = pinnedFrame;
        if (el === null) {
            setStickyAt(undefined);
            setStickyLineAt(undefined);
            return;
        }
        let frame = 0;
        const update = () => {
            frame = 0;
            const head = headerRef.current;
            if (head === null) return;
            const frameBox = head.getBoundingClientRect();
            const bandCopy = head.querySelector<HTMLElement>("[data-slot=stickyBand]");
            const found = stickyRows(body, mountedBoxes(el), frameBox.bottom, bandCopy !== null ? bandCopy.getBoundingClientRect().height : bandPx, rowPx);
            setStickyAt(found.band);
            setStickyLineAt(found.line?.index);
            if (found.line === undefined) return;
            stickyLineTop.current = found.line.top - frameBox.top;
            if (stickyLineRef.current !== null) stickyLineRef.current.style.top = `${stickyLineTop.current}px`;
        };
        const onScroll = () => { if (frame === 0) frame = requestAnimationFrame(update); };
        update();
        el.addEventListener("scroll", onScroll, { passive: true });
        el.addEventListener("transitionend", onScroll);
        return () => {
            el.removeEventListener("scroll", onScroll);
            el.removeEventListener("transitionend", onScroll);
            if (frame !== 0) cancelAnimationFrame(frame);
        };
    }, [pinnedFrame, headerRef, body, bandPx, rowPx]);
    useLayoutEffect(() => {
        if (stickyLineRef.current !== null) stickyLineRef.current.style.top = `${stickyLineTop.current}px`;
    }, [stickyLineAt]);
    const stickyItem = stickyAt !== undefined ? body[stickyAt] : undefined;
    const stuck = stickyLineAt !== undefined ? body[stickyLineAt] : undefined;
    const stuckLine = stickyLineAt !== undefined && stuck !== undefined && stuck.kind === "real" && stuck.group !== undefined
        ? { at: stickyLineAt, r: rowOf[stickyLineAt] ?? -1, row: stuck.row, lg: stuck.group, hit: stuck.hit, dropRow: dropText(stuck) }
        : undefined;
    return (
        <>
            {stickyItem !== undefined && stickyItem.kind === "group" && stickyAt !== undefined && (
                <div className={copyClass} style={{ position: "absolute", top: "100%", left: 0, right: 0 }} aria-hidden="true">
                    <SheetGroupRow
                        styles={styles}
                        columns={columns}
                        registers={registers}
                        gridTemplate={gridTemplate}
                        bandPx={bandPx}
                        r={rowOf[stickyAt] ?? -1}
                        row={stickyItem.row}
                        sourceId={sourceId}
                        number={stickyItem.position + 1}
                        membership={memberships[stickyAt]}
                        draft={draftOf(stickyItem.row.id)}
                        onDiscard={onRowDiscard}
                        group={group}
                        folded={stickyItem.folded}
                        count={stickyItem.count}
                        sticky
                        selC={undefined}
                        range={undefined}
                        picked={false}
                        mixed={bandMixed(rowOf[stickyAt] ?? -1, false)}
                        editor={undefined}
                        onCellDown={onCellDown}
                        onCellDouble={onCellDouble}
                        onCellEnter={onCellEnter}
                        onRowPick={onRowPick}
                        onFold={onFold}
                        drop={dropOn ? rowDrop : undefined}
                        dropRow={dropOn ? dropText(stickyItem) : undefined}
                        foldedGutter={folded}
                        inserts={foldedInserts}
                        color={colors.group(stickyItem.row)}
                    />
                </div>
            )}
            {stuckLine !== undefined && (
                <div ref={stickyLineRef} className={copyClass} style={{ position: "absolute", left: 0, right: 0, zIndex: -1 }} aria-hidden="true">
                    <SheetRow
                        styles={styles}
                        columns={columns}
                        registers={registers}
                        driverColumn={driverColumn}
                        gridTemplate={gridTemplate}
                        rowPx={rowPx}
                        r={stuckLine.r}
                        number={stuckLine.lg.number}
                        row={stuckLine.row}
                        sourceId={sourceId}
                        keys={rowKeys}
                        group={stuckLine.lg}
                        membership={memberships[stuckLine.at]}
                        draft={draftOf(stuckLine.lg.row.id, stuckLine.lg.key)}
                        onDiscard={onRowDiscard}
                        linkCtx={linkCellCtx}
                        selC={undefined}
                        range={undefined}
                        picked={false}
                        hit={stuckLine.hit}
                        editor={undefined}
                        fills={undefined}
                        nextTargetC={undefined}
                        hoverC={undefined}
                        onCellDown={(r, c, e) => { if (e.button === 0) revealLine(stuckLine.at, false); onCellDown(r, c, e); }}
                        onCellDouble={onCellDouble}
                        onCellEnter={onCellEnter}
                        onRowPick={(r, e) => { if (e.button === 0) revealLine(stuckLine.at, false); onRowPick(r, e); }}
                        onTake={onTake}
                        onFillRow={onFillRow}
                        subRowCount={stuckLine.lg.row.lines[stuckLine.lg.index]?.subRows.length ?? 0}
                        subRowsOpen
                        onSubRows={(r, all) => { revealLine(stuckLine.at, all); onSubRows(r, all); }}
                        noun={noun}
                        sticky
                        drop={dropOn ? rowDrop : undefined}
                        dropRow={dropOn ? stuckLine.dropRow : undefined}
                        foldedGutter={folded}
                        inserts={foldedInserts}
                        color={colors.line(stuckLine.lg)}
                    />
                </div>
            )}
        </>
    );
});

/** The rows' scroll element: sideways as wide as the columns; on a phone, snapping to a column — past a pinned one (SH1.3). */
const WIDE_ROOT_CSS = { overflowX: "auto" } as const;

const PHONE_ROOT_CSS = { overflowX: "auto", scrollSnapType: "x mandatory", scrollbarWidth: "none" } as const;

const PHONE_PINNED_ROOT_CSS = { ...PHONE_ROOT_CSS, scrollPaddingLeft: `${PHONE_PIN_PX}px` } as const;

/**
 * Puts the sheet's shared state together as the parts the frame places (see the module docs).
 *
 * @param value - The Sheet root value
 * @param sheetDecode - The decoded columns, layout, callbacks, narrowing and row source
 * @param sheetSession - The store, the lens, the paging, the session and the rows
 * @param sheetBody - The body, the row space and the cells at each place
 * @param sheetMachine - The machine's context and dispatch
 * @param sheetEffects - The effect runner and what its effects reach
 * @param sheetGestures - The history's runner, the discard and the insertion
 * @param sheetInput - The cells' and the grid's handlers
 * @param sheetOpenEditor - The styles and the open editor
 * @param sheetReading - The loading line and the frame's loading facts
 * @param sheetJumps - The key search, the scroll's anchor and the issue gone to
 * @param sheetViewTabs - The view tabs, the summary and the folds
 * @param sheetRing - The strip, the active cell and the hint
 * @param sheetScroll - The scroll's report, the sizes and the motion
 * @param sheetRowParts - The rows' drop, seams, inserts and runs
 * @param sheetActions - The action host, its overlay and the phone's bottom container
 * @param sheetColors - Each row's colour, while Colour by is on
 * @param sheetRows - The row renderer
 * @param sheetInspector - The inspector's reads and gestures, and a host's Add and Delete
 * @param sheetDrops - The library's ⏎ and the phone's Library
 * @returns The parts
 */
export function useSheetAssembled(value: SheetRootValue, sheetDecode: SheetDecode, sheetSession: SheetSession,
    sheetBody: SheetBody, sheetMachine: SheetMachine, sheetEffects: SheetEffects, sheetGestures: SheetGestures,
    sheetInput: SheetInput, sheetOpenEditor: SheetOpenEditor, sheetReading: SheetReading, sheetJumps: SheetJumps,
    sheetViewTabs: SheetViewTabs, sheetRing: SheetRing, sheetScroll: SheetScroll, sheetRowParts: SheetRowParts,
    sheetActions: SheetActions, sheetColors: SheetRowColors, sheetRows: SheetRows, sheetInspector: SheetInspector,
    sheetDrops: SheetDrops): SheetParts {
    const {
        allColumns, bandPx, canInsertGroups, canInsertRows, chrome, colorBy, columns, copilotOn, decodedRows, driverColumn, folded, gridId,
        gridTemplate, group, gutterPx, holds, hostGrid, hostLayout, keyed, lensWanted, loose, minWidth, narrowing, noun,
        numberPx, pagedColumns, pagedSource, pagerColumns, phoneColumns, phoneFrame, pinPx, pinned, railExtras, readOnly, registers,
        rowKeys, rowNumbers, rowPx, rowsPart, setRowNumbers, setViewport, slotPx, sourceId, viewPx, viewport, words,
    } = sheetDecode;
    const {
        canEdit, changesOf, childField, conflictPlaceOf, draftOf, draftType, draftVersion, draftsElsewhere, editingState, exhausted, gestureCount, keyHeld, landRef,
        landing, landingRoot, landingStyles, layer, lens, lensDrawn, locked, optimiseTypes, optimiseWhole, optimised, paging, readiness, rows,
        rowsQuery, run, session, keepOptimised, clearOptimised, sourceRows, standingIn, total, totalRevision, ui,
    } = sheetSession;
    const { body, colCount, lensLayout, linkCellCtx, memberships, rowAt, rowSpace, wireContextAt } = sheetBody;
    const { ctx, emptyNarrowing } = sheetMachine;
    const { cardRef, scrollTarget, toolbarRef } = sheetEffects;
    const { actedRef, anchorFor, onHistoryAction, onInsert, onRowDiscard } = sheetGestures;
    const {
        actionApi, onCellDouble, onCellDown, onCellEnter, onCopy, onFillRow, onGridLeave, onKeyDown, onPaste, onRowPick,
        onTake,
    } = sheetInput;
    const { edit, onStripAction, styles } = sheetOpenEditor;
    const { busy, cold, line, loadingFacts, sourceFailure } = sheetReading;
    const { onAnchorChange, pickSearch, restoreAnchor } = sheetJumps;
    const { count, foldAll, lensMatches, onFold, onSubRows, summary, tabs, wholeCount } = sheetViewTabs;
    const {
        activeCell, ariaRowCount, hint, previewed, ringCol, ringItem, said, strip, suggested, unreadRuns, wr,
    } = sheetRing;
    const {
        anchorable, headerRef, itemKey, moving, range, reportRange, revealLine, setNumberProbe, sizeOf, widest,
    } = sheetScroll;
    const {
        bandMixed, dropOn, foldedInserts, insertActions, insertLayerRef, onSeamLeave, railNouns, rowDrop, rowsNoun,
        seam, seamsOn,
    } = sheetRowParts;
    const { actionBar, actionOverlayNode, cellEditor, entryActions, entryHeld } = sheetActions;
    const { renderRow, headerLayer } = sheetRows;
    const { addRow, conflictPlace, conflictValue, goToIssue, holdRow, inspect, removeRowsById, ringRow, rowName, rowWhere, versionOf } = sheetInspector;
    const { enter, phoneLibrary } = sheetDrops;
    // ── The app's optimiser's parts (#1409, #1418, east-workspace#1622) ────
    // The eye before the history item, the banner, the footer line and the legend, over the run (`use-session.ts`); the
    // request is the rail's narrowing and, over one entry's rows, the entry's key, and the answer's patch lands as one
    // step once the rows have moved.
    const period = sheetOptimisePeriod(wholeCount, group !== undefined ? noun : undefined, rowsNoun, words);
    // The eye is listed only where the rows can be optimised (ruled 25 Oct 2026): never read only. It waits on none of
    // the rows' reads: the function reads the rows itself, and its answer lands on what the sheet holds then.
    const optimiseParts = useOptimiseParts<SheetOptimiseRequest>({
        run, landing, period, readOnly,
        request: (n) => sheetOptimiseRequest(optimiseTypes, optimiseSlice(chrome), n), landKey: rows,
    });
    actedRef.current = optimiseParts.acted;
    const originalVersion = editingState.original;
    const recordVersions = editingState.recordVersions;
    const standsUnder = editingState.under;
    const projectDraft = editingState.project;
    const landAfter = optimiseParts.landAfter;
    landRef.current = (result, _request, n, read) => {
        const runText = words.number(n);
        // A row as the sheet holds it: the session's version, else the source's — and, for one neither holds nor the
        // drafts removed, the record's own, read by its key (rule 8): `undefined` while that read is on its way.
        const standing = (id: string): EntryVersion | undefined => {
            const version = versionOf(id) ?? originalVersion(id);
            if (version.draft !== undefined || session.entries.has(id) || optimiseWhole) return version;
            const byKey = read("rows", id);
            if (byKey === undefined) return undefined;
            if (byKey.type !== "some") return version;
            const draft = liftDraft(draftType, byKey.value);
            return { draft, wire: projectDraft(id, draft, undefined), place: keyed ? some(variant("keyOrder", null)) : version.place };
        };
        const whole = (id: string, version: EntryVersion): unknown => normalizeDraft(draftType, version.draft, id).domain;
        const landed = landSheetOptimise({
            editing: value.editing, types: optimiseTypes, draftType, keyed, result, label: optimiseMessages.step({ run: runText }), runText,
            versionOf: (id) => standing(id) ?? originalVersion(id),
            held: (id): option<unknown> | undefined => {
                const version = standing(id);
                if (version === undefined) return undefined;
                return version.draft === undefined ? none : some(whole(id, version));
            },
            // A draft with a field still missing, or text that could not be read: no whole row, and the function read it as saved.
            incomplete: (id) => {
                const version = versionOf(id) ?? originalVersion(id);
                return version.draft !== undefined && whole(id, version) === undefined;
            },
            // A row as the sheet names it — its first text column's text, else its key — as its history's issues name it.
            nameOf: rowName,
            // An answer is an edit like any other (east-workspace#1709, ruling 14): a row it moves under the key its row
            // builds takes the run's marks there, and one a row's key refuses is said in the footer's words for it.
            record: recordVersions, under: standsUnder, words, before: optimised,
        });
        // Rows the sheet does not hold are read by their keys, and the answer lands once they are (rule 8).
        return optimiseLandedCounts(landed, (left) => { keepOptimised(left); landAfter(n); });
    };
    // What a run left on the rows goes with the drafts (R17): once nothing is pending — Save, Discard — nothing is
    // marked. An Undo leaves nothing pending too, but its Redo brings the run's step back (R9): what the run left is
    // kept while that step is the next to redo.
    const sessionPending = session.pending;
    // `draftVersion` tracks the session's pending count and its redo stack, which the session object itself does not move with.
    useEffect(() => {
        if (sessionPending === 0 && session.nextRedo?.origin !== "optimise") clearOptimised();
    }, [sessionPending, draftVersion, session, clearOptimised]);
    const flash = optimised !== undefined && landing.lit;

    // ── The parts' facts: the toolbar's items (§7), the root, the footer ──
    const editDirty = ui.edit !== null && !editUnchanged(ui.edit, ctx);
    const historyItem = useMemo(() => (!readOnly ? historyToolbarItem({
        session, words, editing: editDirty, onAction: onHistoryAction, onIssue: goToIssue, where: rowWhere,
        conflictValue, conflictPlace, locked,
    }) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- draftVersion tracks session pending/undo/redo/status changes and readiness tracks session.recheck() updates on the stable session reference.
    [readOnly, session, draftVersion, readiness, words, editDirty, onHistoryAction, goToIssue, rowWhere, conflictValue, conflictPlace, locked]);
    const toolbarParts = useSheetToolbarPartsFor({
        styles,
        chrome,
        nouns: railNouns,
        count,
        // Loaded rows only, while nothing narrows them: a `rows` source pages the record's own narrowing.
        partial: pagedSource !== undefined && !exhausted && rowsPart === undefined,
        tabs,
        search: pickSearch,
        // The session's error is the frame's banner (#1184), never a line under the item. Its issues button goes to the
        // first issue as the Issues tab's lines do: sought where its row is not drawn, its filters cleared where they hide it.
        // An open editor lights the history's buttons only while its commit would write: one opened on a cell and not
        // yet typed in holds nothing to save (#1680's review).
        history: historyItem,
        optimise: optimiseParts.toolbarItem,
        flash,
        // A host's own chips after the slices', the Record's hidden columns (east-workspace#1844 A6-9).
        extras: railExtras,
        color: colorBy.by.item,
    });
    const toolbarItems = useMemo(() => sheetToolbarRow(toolbarParts), [toolbarParts]);
    const toolbar = { items: toolbarItems, parts: toolbarParts, ref: toolbarRef };
    // What of the batch falls only in columns the viewer hides (east-workspace#1844 A6-13): the conflicts still to choose
    // and the issues — Issues' list, which holds no conflict's — that a host hiding columns flags. Nothing while every
    // column is drawn. A conflict the sheet's reads place among the cells from data falls on the cells it changes at the
    // day shown (east-workspace#1915, B3): one that stands at another day is in no column here.
    const issueList = inspect.issues;
    const outOfSight = useMemo(() => outOfSightOf(session, issueList, allColumns, columns, draftType, childField, conflictPlaceOf),
        // eslint-disable-next-line react-hooks/exhaustive-deps -- draftVersion tracks changes within the stable transaction session: its conflicts move it.
        [session, draftVersion, issueList, allColumns, columns, draftType, childField, conflictPlaceOf]);
    // What a host's own chrome counts and changes (#1533). The record's rows and the narrowing's, the drafts applied:
    // each new row one more of both — under the lens a planner's row stands among the narrowing's until the record says
    // otherwise — and each row a draft removes one fewer; a Save's, only while the count was read before it (#1536).
    // The narrowing's count is the lens's placement, read with the record's count; else its layout's, read with the rows
    // it draws — which a Save's rows are drawn over only while they were read before it.
    const savedFrom = editingState.savedFrom;
    const ofRecord = layerCounts(layer, savedFrom, totalRevision);
    const recordTotal = decodedRows !== undefined ? rows.length : total === undefined ? undefined : total + ofRecord.added - ofRecord.removed;
    const narrowedCount = !lensDrawn ? undefined : lensMatches ?? lensLayout?.hits;
    const ofNarrowing = narrowedCount === undefined ? undefined : layerCounts(layer, savedFrom, lensMatches !== undefined ? lens.revision : undefined, sourceRows);
    // The rows from one row to another as the grid draws them (east-workspace#1915, B5-11): a host's run of ticks. A run of
    // rows not read, or whose read failed, between them leaves which rows stand there unknown; a line, a sub row, a blank
    // and a proposal are no row a host names.
    const between = useCallback((from: string, to: string): readonly string[] | undefined => {
        const a = anchorBodyIndex(body, from);
        const b = anchorBodyIndex(body, to);
        if (a < 0 || b < 0) return undefined;
        const ids: string[] = [];
        for (let i = Math.min(a, b); i <= Math.max(a, b); i++) {
            const it = body[i];
            if (it === undefined || it.kind === "band" || it.kind === "failed") return undefined;
            if (it.kind === "group" || (it.kind === "real" && it.group === undefined)) ids.push(it.row.id);
        }
        return a <= b ? ids : ids.reverse();
    }, [body]);
    const entriesWhole = decodedRows !== undefined || (!unreadRuns && (lensDrawn ? lensLayout !== undefined : paging.exhausted));
    const shownCount = !lensDrawn ? recordTotal : narrowedCount === undefined || ofNarrowing === undefined ? undefined : narrowedCount + ofNarrowing.added - ofNarrowing.removed;
    const gestures = gestureCount.current;
    const moved = editingState.moved;
    const renumbered = editingState.session.renumbered;
    // One object while what it holds holds, in a context of its own (`index.tsx`): what reads it alone — a host's
    // Details — draws again only as it moves, never at a hover or the frame's width (a hand test, 8 Dec 2026).
    const entries = useMemo((): SheetEntries => ({
        rows,
        changes: changesOf,
        whole: entriesWhole,
        count: { shown: shownCount, total: recordTotal },
        narrowing: rowsQuery,
        notice: ui.msg,
        gestures,
        add: addRow,
        remove: removeRowsById,
        hold: holdRow,
        moved,
        renumbered,
        draftsElsewhere,
        outOfSight,
        // A host's holds as the grid has them at its width, the range that stands, and an action taken on the rows it
        // names by their ids (east-workspace#1915).
        holds,
        range,
        actions: entryActions,
        actionHeld: entryHeld,
        between,
        // The ring put on a row a host's own gesture names: a Record's box pressed, ticking its row (ruled 8 Dec 2026).
        ring: ringRow,
    }), [rows, changesOf, entriesWhole, shownCount, recordTotal, rowsQuery, ui.msg, gestures, addRow, removeRowsById, holdRow, moved, renumbered,
        draftsElsewhere, outOfSight, holds, range, entryActions, entryHeld, between, ringRow]);
    const root: SheetRootFacts = {
        partial: pagedSource !== undefined && !exhausted,
        copilot: copilotOn,
        lens: lensWanted,
        view: ui.tabs.active ?? undefined,
        moving,
    };
    // Ask again: the lens's reads while it narrows the rows, else the pages' (#853, #1349).
    const lensRetry = lens.retry;
    const pagesRetry = paging.retry;
    const retrySource = useCallback(() => { if (lensWanted) lensRetry(); else pagesRetry(); }, [lensWanted, lensRetry, pagesRetry]);
    const footer: SheetFooterProps = {
        items: value.footer, summary, hint, said, message: ui.msg === null ? "" : noticeText(ui.msg, words), refused: noticeRefuses(ui.msg), loading: line, noun: rowsNoun, onRetry: retrySource,
        optimise: { line: optimiseParts.line, legend: optimiseParts.legend },
    };
    const legend = colorBy.by.legend({ phone: phoneFrame });
    const history: SheetHistory = { session, onAction: onHistoryAction };
    const optimise: SheetOptimiseParts = { banner: optimiseParts.banner, landing: { ref: landingRoot, attributes: landing.attributes, css: landingStyles.main } };
    // Where a phone's window rests, read as the pager reads it, for a host's header (#1536): a group's label is cut to
    // its columns in view, so it holds clear of the pinned column as the window pages.
    const hostPhone = hostGrid !== undefined && phoneFrame;
    const [windowFirst] = useWindowFirst(hostPhone ? viewport?.frame ?? null : null, slotPx, Math.max(0, pagerColumns.length - phoneColumns));

    if (sourceFailure !== undefined) {
        const failure = (
            <Box css={styles.diagnostic} data-sheet-error role="alert">
                {words.m.noSource({ reason: sourceFailure })}
                <SheetRetry styles={styles} onRetry={retrySource} />
            </Box>
        );
        return { styles, root, toolbar, grid: null, footer, legend, loading: loadingFacts, history, failure, inspect, enter, optimise, phoneLibrary, entries };
    }

    const HostHeader = hostGrid?.Header;
    // Each header lays the grid's selection layer over itself, last (east-workspace#1915): the rule under it is the rule
    // over the body's first row.
    const header = (
        <Box ref={headerRef} css={styles.headerHost}>
            {HostHeader !== undefined
                // A host's header (#1531): its column cells are `headerCell`s, as the Sheet's, which a key's reveal reads.
                ? <HostHeader columns={columns.list} gridTemplate={gridTemplate} layout={hostLayout} rowPx={rowPx} rowIds={rows.map((row) => row.id)} whole={entries.whole}
                    frame={viewport?.frame ?? null}
                    columnWindow={hostPhone && slotPx > 0 ? { first: windowFirst, inView: phoneColumns, slotPx } : undefined} layer={headerLayer} />
                : <SheetHeader styles={styles} columns={columns.list} gridTemplate={gridTemplate} picked={wr !== null} foldAll={foldAll} rowNumbers={rowNumbers}
                    selected={phoneFrame && ui.selEnd === null && (ringItem?.kind === "real" || ringItem?.kind === "group") ? ringCol : undefined} layer={headerLayer} />}
            {group !== undefined && (
                <SheetStickyCopies
                    pinnedFrame={viewport?.frame ?? null}
                    headerRef={headerRef}
                    body={body}
                    rowOf={rowSpace.rowOf}
                    memberships={memberships}
                    group={group}
                    sourceId={sourceId}
                    rowKeys={rowKeys}
                    styles={styles}
                    columns={columns}
                    registers={registers}
                    driverColumn={driverColumn}
                    gridTemplate={gridTemplate}
                    bandPx={bandPx}
                    rowPx={rowPx}
                    draftOf={draftOf}
                    onRowDiscard={onRowDiscard}
                    bandMixed={bandMixed}
                    linkCellCtx={linkCellCtx}
                    onCellDown={onCellDown}
                    onCellDouble={onCellDouble}
                    onCellEnter={onCellEnter}
                    onRowPick={onRowPick}
                    onFold={onFold}
                    onTake={onTake}
                    onFillRow={onFillRow}
                    onSubRows={onSubRows}
                    revealLine={revealLine}
                    noun={noun}
                    dropOn={dropOn}
                    rowDrop={rowDrop}
                    folded={folded}
                    foldedInserts={foldedInserts}
                    colors={sheetColors}
                />
            )}
        </Box>
    );
    // A host's empty state (#1531): under its header, once every row is read and the narrowing leaves none to show.
    const HostEmpty = hostGrid?.Empty;
    const searched = narrowing !== undefined && narrowingQuery(narrowing).trim() !== "";
    const narrowedAll = narrowing !== undefined && emptyNarrowing !== undefined && !narrowingEqual(narrowing, emptyNarrowing);
    const empty = HostEmpty !== undefined && narrowing !== undefined && narrowedAll && body.length === 0 && cold !== true && !busy
        ? <HostEmpty query={searched} onClear={() => { if (chrome !== undefined) writeNarrowing(chrome, searched ? clearSearch(narrowing) : clearNarrowing(narrowing)); }} />
        : undefined;
    // The strip docked under the rows: an action's, else the Sheet's — or a host's (#1533), its own words for the cell
    // under the pointer, else the ring's, and the Sheet's while that speaks of what is in hand.
    const actionStrip = actionApi.current?.strip();
    const sheetStrip = actionStrip ?? strip;
    const HostStrip = hostGrid?.Strip;
    const stripItem = previewed === undefined ? undefined : rowAt(previewed.r);
    const stripColumn = previewed === undefined ? undefined : columns.list[previewed.c];
    const stripR = previewed?.r;
    const stripAt = stripR !== undefined && stripItem?.kind === "real" && stripColumn !== undefined
        ? { r: stripR, row: stripItem.row, column: stripColumn, changes: changesOf(stripItem.row.id, stripItem.row), wireContext: () => wireContextAt(stripR) } : undefined;
    const stripNode = HostStrip !== undefined
        ? <HostStrip styles={styles} model={sheetStrip} onAction={onStripAction} own={edit !== null || ui.selEnd !== null || suggested !== undefined || actionStrip !== undefined}
            at={stripAt} columns={columns} registers={registers} writable={canEdit && editingState.available} />
        : <SheetStrip styles={styles} model={sheetStrip} onAction={onStripAction} />;
    // The grid with its strip (SB4): the card — the header, the rows and the
    // insertion layer — the insertion strip, and the strip docked under them.
    const grid = (
        <>
            {/* A phone's column pager over the grid (SH1): the window of columns beside any pinned one — its `Row number` the Sheet's own. */}
            {phoneFrame && pagedColumns.length > phoneColumns && (
                <SheetPager styles={styles} frame={viewport?.frame ?? null} columns={pagerColumns} slotPx={slotPx} inView={phoneColumns} rowNumbers={rowNumbers}
                    onRowNumbers={hostGrid === undefined ? setRowNumbers : undefined} />
            )}
            <Box
                ref={cardRef}
                id={gridId}
                css={styles.card}
                tabIndex={0}
                data-sheet-card
                // Where the gutter ends — what the seam lines start from — whether it folded (#1215), and how wide its number column is.
                data-gutter={folded ? "folded" : undefined}
                // A phone's frame (`Mobile Sheet Spec.md`): its window of columns, any pinned column, its band across the view.
                data-phone={phoneFrame ? "" : undefined}
                data-pin={pinned ? "" : undefined}
                data-row-numbers={rowNumbers ? "" : undefined}
                style={{ "--sheet-gutter": `${gutterPx}px`, "--sheet-number": `${numberPx}px`, "--sheet-view": `${viewPx ?? 0}px`, "--sheet-pin": `${pinPx}px` } as CSSProperties}
                role="grid"
                // Rows that stand in — a narrowing's last, those a key's far jump holds, or the last reading's while their
                // source reads them another way (#1599) — are retained (#1398, CL8, CL10): readable and walked by the
                // keys, the frame's main busy, and taking no edit, drag or drop.
                aria-disabled={standingIn || keyHeld ? true : undefined}
                aria-rowcount={ariaRowCount}
                aria-colcount={colCount + (hostGrid !== undefined && gutterPx === 0 ? 0 : 1)}
                aria-multiselectable
                aria-activedescendant={activeCell}
                onKeyDown={onKeyDown}
                onCopy={onCopy}
                onPaste={onPaste}
                onMouseLeave={hostGrid !== undefined ? onGridLeave : undefined}
            >
                <VirtualRows
                    height={undefined}
                    maxHeight={undefined}
                    fillParent
                    header={header}
                    // A host's grid has no padding under its rows (#1531): its empty state, when it shows one.
                    footer={hostGrid === undefined ? <div style={{ height: `${BOTTOM_PAD_PX}px` }} /> : empty}
                    count={body.length}
                    estimateSize={sizeOf}
                    getItemKey={itemKey}
                    anchorable={anchorable}
                    // At its very start the sheet stays on its start (#1599): a row put back first — one removed here and
                    // taken back as another session left it — or one added there is shown, never left under the header.
                    startStays
                    onViewport={setViewport}
                    renderRow={renderRow}
                    minWidth={`${minWidth}px`}
                    headerZIndex={6}
                    scrollToIndex={scrollTarget?.index}
                    scrollNonce={scrollTarget?.nonce}
                    scrollAlign={scrollTarget?.align ?? "auto"}
                    onRangeChange={pagedSource !== undefined ? reportRange : undefined}
                    sizeVersion={lensDrawn ? lens.sizeVersion : paging.sizeVersion}
                    // Where the scroll rests, persisted and restored as an item (#857).
                    onAnchorChange={onAnchorChange}
                    restoreAnchor={restoreAnchor}
                    // A phone's columns snap to the window's slots, past any pinned column (SH1.3).
                    rootCss={phoneFrame ? (pinned ? PHONE_PINNED_ROOT_CSS : PHONE_ROOT_CSS) : WIDE_ROOT_CSS}
                />
                {seam !== undefined && seamsOn && (
                    <SheetInsertLayer ref={insertLayerRef} styles={styles} seam={seam} actions={insertActions(seam.r, seam.side)} onLeave={onSeamLeave} />
                )}
                {/* What the number column is measured by: the widest numbers, drawn as the rows draw them at their boldest (a hit's) — never shown, never hit. */}
                <Box as="span" ref={setNumberProbe} css={styles.numberMeasure} data-slot="numberMeasure" aria-hidden="true">
                    <Box as="span" css={styles.gutterNumber} data-hit="">{widest.plain}</Box>
                    {widest.chevron > 0 && <Box as="span" css={styles.gutterNumber} data-hit="" data-chevron="">{widest.chevron}</Box>}
                </Box>
            </Box>
            {/* With rows picked; or, with none, only once a completed read says there are none (#1398, CL13) — never while a paged source is still read. */}
            {hostGrid === undefined && (wr !== null && edit === null || (rows.length === 0 && exhausted)) && canEdit && editingState.available && <SheetInsertStrip styles={styles}
                ordered={!keyed || anchorFor(ui.sel.r, "before").child !== undefined}
                above={canInsertRows ? () => onInsert("row", wr?.r0 ?? ui.sel.r, "before") : undefined}
                below={canInsertRows && (group === undefined || loose || rows.length > 0) ? () => onInsert("row", wr?.r1 ?? ui.sel.r, "after") : undefined}
                group={canInsertGroups ? () => onInsert("group", wr?.r1 ?? ui.sel.r, "after") : undefined}
                noun={noun.singular} />}
            {cellEditor ?? actionBar ?? stripNode}
            {actionOverlayNode}
        </>
    );
    return { styles, root, toolbar, grid, footer, legend, loading: loadingFacts, history, failure: undefined, inspect, enter, optimise, phoneLibrary, entries };
}
