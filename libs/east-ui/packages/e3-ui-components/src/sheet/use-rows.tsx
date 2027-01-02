/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Drawing the rows: each body item as the grid draws it — a run not read yet, a sub row, a proposal, a band, a row a host
 * draws, or the Sheet's own row — with what the optimiser's runs left on it, its colour (`use-colors.ts`), and each row's share of the grid's
 * selection and of the fill handle's drag (east-workspace#1915): the range's outline, the handle on its corner, the
 * dashed extent a drag of it will fill and each target cell's coming value, drawn by one layer under the Sheet's rows
 * and a host's alike (`selection-layer.ts`, `SelectionLayer.tsx`). The part of the handle that reaches past its row
 * onto what stands under it — a row, a band, a sub row, a proposal or a run of rows not drawn yet — is drawn by that
 * item's layer, and what lies on the rule over a box's first row — the box's top side where the look draws on the
 * gridlines, and the top of a square on a top corner — by the layer of the item over that row, the header's over the
 * body's first (`headerLayer`). Each hears where they fall from the grid's store, never from the item's props: so as the
 * selection moves, no item is drawn again for it (#858). A row's layer is placed there by its row, the store saying which
 * rows stand directly above and under it, so a run landing beside a row never draws the row again either (#1398, CL9).
 *
 * @packageDocumentation
 */

import { useCallback, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { StringType, equalFor, none } from "@elaraai/east";
import { lineId } from "./model.js";
import type { SheetRowMarks } from "./optimise.js";
import { SheetFillPreview, SheetRow, SheetRunRow, SheetProposalRow, SheetGroupRow, SheetRowBoundary, SheetSubRow } from "./Rows.js";
import { fillRows, fillTargets } from "./sheet-types.js";
import {
    extentRows, handleSpill, selectionLids, selectionParts, selectionPartsKey, type ExtentPlace, type SelectionColumns, type SelectionGeometry,
    type SelectionLid,
} from "./selection-layer.js";
import { SelectionLayer, SelectionSpills, drawsOnRules, type SelectionLook } from "./SelectionLayer.js";
import type { SheetCellValue, SheetRowValue } from "./values.js";
import type { SheetDecode } from "./use-decode.js";
import type { SheetSession } from "./use-session.js";
import type { SheetBody } from "./use-body.js";
import type { SheetEffects } from "./use-effects.js";
import type { SheetGestures } from "./use-gestures.js";
import type { SheetInput } from "./use-input.js";
import type { SheetOpenEditor } from "./use-open-editor.js";
import type { SheetViewTabs } from "./use-view-tabs.js";
import type { SheetRing } from "./use-ring.js";
import type { SheetScroll } from "./use-scroll.js";
import type { SheetRowParts } from "./use-row-parts.js";
import type { SheetActions } from "./use-actions.js";
import type { SheetRowColors } from "./use-colors.js";
import { ariaRowIndexOf, dropText } from "./items.js";
import { refusedRowOf } from "./refusal.js";
import { rowLockReason } from "./lock.js";

const stringEqual = equalFor(StringType);

/** A share of the selection that shows no coming value. */
const NO_PREVIEWS: readonly (ReactNode | undefined)[] = [];

/** No lid over any row: no selection drawn. */
const NO_LIDS: readonly SelectionLid[] = [];

/** How many rows' layers with no share of their own are kept before they are let go together (see `empties`). */
const EMPTY_LAYERS = 1024;

/**
 * Builds the virtual rows' renderer (see the module docs).
 *
 * @param sheetDecode - The decoded columns, layout, callbacks, narrowing and row source
 * @param sheetSession - The store, the lens, the paging, the session and the rows
 * @param sheetBody - The body, the row space and the cells at each place
 * @param sheetEffects - The effect runner and what its effects reach: what a fill writes, cell by cell
 * @param sheetGestures - The history's runner, the discard and the insertion
 * @param sheetInput - The cells' and the grid's handlers
 * @param sheetOpenEditor - The styles and the open editor
 * @param sheetViewTabs - The view tabs, the summary and the folds
 * @param sheetRing - The strip, the active cell and the hint
 * @param sheetScroll - The scroll's report, the sticky rows, the sizes and the motion
 * @param sheetRowParts - The rows' drop, seams, inserts and runs
 * @param sheetActions - The action host, its overlay and the phone's bottom container
 * @param sheetColors - Each row's colour, while Colour by is on
 * @returns The row renderer
 */
export function useSheetRows(sheetDecode: SheetDecode, sheetSession: SheetSession, sheetBody: SheetBody,
    sheetEffects: SheetEffects, sheetGestures: SheetGestures, sheetInput: SheetInput, sheetOpenEditor: SheetOpenEditor,
    sheetViewTabs: SheetViewTabs, sheetRing: SheetRing, sheetScroll: SheetScroll, sheetRowParts: SheetRowParts,
    sheetActions: SheetActions, sheetColors: SheetRowColors) {
    const {
        bandPx, columns, driverColumn, folded, gridId, gridTemplate, group, gutterPx, hostGrid, hostLayout, noun,
        registers, rowKeys, rowPx, size, sourceId, subRowPx, viewPx,
    } = sheetDecode;
    const { canEdit, changesOf, draftOf, editingState, optimised, ui } = sheetSession;
    // A row's wire context through one function while the rows move (`wireContextAt`): a window landing beside a row
    // never draws it again (#1398, CL9).
    const { body, colCount, linkCellCtx, memberships, metaAt, rowAt, rowSpace, wireContextAt } = sheetBody;
    const { fillCellAt } = sheetEffects;
    const { onRowDiscard } = sheetGestures;
    const {
        onCellDouble, onCellDown, onCellEnter, onFillHandleDown, onFillRow, onProposalAccept, onProposalPick, onProposalReject,
        onRowPick, onTake,
    } = sheetInput;
    const { edit, styles } = sheetOpenEditor;
    const { onFold, onSubRows } = sheetViewTabs;
    const { anchorR, nextTarget, wr } = sheetRing;
    const { arriving, editorAt, rangeCols, rect, sizeOf } = sheetScroll;
    const {
        bandMixed, dropOn, foldedInserts, insertPreview, movesGroups, movesLines, movesRows, onRowSeamEnter,
        onSeamLeave, retryRead, rowDrop, rowsNoun, runLoading, seamSide, seamsOn,
    } = sheetRowParts;
    const { rowActions } = sheetActions;
    // What the runs of the optimiser left on each row (#1409, R25), by the row's id — a line's by its line id — while the
    // drafts hold it: each row is handed its own marks, held still until a run touches it again.
    const marks: ReadonlyMap<string, SheetRowMarks> | undefined = optimised?.rows;
    // The row the last gesture was refused on, for its key, while the footer says so: it is marked where it stands.
    const refusedRow = refusedRowOf(ui.msg);
    const refusedId = refusedRow?.id;
    const refusedTurn = refusedRow?.turn;
    // The grid's selection as each row draws its share of it (east-workspace#1915): the range's outline — a range of more
    // than one cell; one cell is ringed by its own look — the handle on the corner of what it ends, wherever the grid takes
    // edits and no editor is open, and, while the handle is dragged past the selection, the rows it will fill. None before
    // the ring is placed, nor in a phone's frame, which drags no handle.
    const ranged = !ui.ringless && (rect.r1 > rect.r0 || rect.c1 > rect.c0);
    const targets = fillTargets(ui);
    const t0 = targets?.t0;
    const t1 = targets?.t1;
    const up = targets?.up;
    const handle = canEdit && editingState.available && edit === null;
    const geometry = useMemo((): SelectionGeometry | undefined => (ui.ringless || hostLayout.phone ? undefined : {
        rect: { r0: rect.r0, r1: rect.r1, c0: rect.c0, c1: rect.c1 },
        range: ranged,
        extent: t0 === undefined || t1 === undefined || up === undefined ? undefined : { t0, t1, up },
        handle,
    }), [ui.ringless, hostLayout.phone, rect.r0, rect.r1, rect.c0, rect.c1, ranged, t0, t1, up, handle]);
    const selectionColumns = useMemo((): SelectionColumns => ({ count: columns.list.length, lead: hostLayout.lead, held: hostLayout.held }),
        [columns, hostLayout]);
    // The look each grid asks — the Sheet's own rows the design system's sheet cell, a host's its own — and what draws a
    // target cell's coming value: the Sheet's cell, or the host's, which shows none where the host gives none.
    const look: SelectionLook = hostGrid === undefined ? "sheet" : hostGrid.selection ?? "table";
    const onRules = drawsOnRules(look);
    const Preview = hostGrid === undefined ? SheetFillPreview : hostGrid.FillPreview;
    // Each row a drag will fill, to the row of the selection it copies, bands passed over: as letting go fills it.
    const sourceOf = useMemo(() => (geometry?.extent === undefined ? undefined
        : fillRows(geometry.rect.r0, geometry.rect.r1, geometry.extent.t0, geometry.extent.t1, geometry.extent.up, (x) => rowAt(x)?.kind === "group")),
    [geometry, rowAt]);
    // Where the drag's extent stands down the rows, by the heights the frame gives what the body holds: each row's part of
    // its sides is placed by it, so they are one dashed line the extent's whole length.
    const extentDown = useMemo(() => (geometry?.extent === undefined ? undefined : extentRows(geometry.extent, rowSpace.bodyIndexOf, sizeOf)),
        [geometry, rowSpace, sizeOf]);
    // Each row's share as it was last drawn, by what tells two shares apart: the rows are memo'd on their props, so a row
    // is handed the same element while its share holds, and drawn again only as its share moves. What a share is drawn
    // with, moved, draws every share again. A share showing no coming value is drawn with the grid's look and columns
    // alone, and is kept apart from those showing them, a drag's, which are drawn with what the body holds: a run landing
    // moves that, and would draw every row of a range again (#1398, CL9).
    const shares = useMemo(() => new Map<number, { key: string; node: ReactNode }>(),
        // eslint-disable-next-line react-hooks/exhaustive-deps -- what a share is drawn with: each moved draws every share again
        [look, gridTemplate, selectionColumns.lead, onFillHandleDown]);
    const previewing = useMemo(() => new Map<number, { key: string; node: ReactNode }>(),
        // eslint-disable-next-line react-hooks/exhaustive-deps -- what coming values are drawn with: each moved draws every such share again
        [look, Preview, gridTemplate, selectionColumns.lead, onFillHandleDown, styles, columns, hostLayout, registers, driverColumn, linkCellCtx, fillCellAt, metaAt]);
    // Where the handle's spill falls — the part of the square that reaches past its row onto the row under it, which that
    // row's layer draws — and the lids — what lies on the rule over a row, which the item over it draws, the header over
    // the first — and where each row stands in the body, which tells a row's layer the rows beside it: each layer hearing
    // them here rather than from its props, moved as each draw commits, before the page paints.
    const [spills] = useState(() => new SelectionSpills());
    const spill = useMemo(() => (geometry === undefined ? undefined : handleSpill(geometry, selectionColumns)), [geometry, selectionColumns]);
    const lids = useMemo(() => (geometry === undefined ? NO_LIDS : selectionLids(geometry, selectionColumns, onRules)), [geometry, selectionColumns, onRules]);
    useLayoutEffect(() => { spills.set(spill, lids, rowSpace.bodyIndexOf); }, [spills, spill, lids, rowSpace]);
    // The layer of an item with no share of its own — a row's or a band's outside the selection, by its row, and every
    // sub row's, proposal's and run's, which hold none, by the rows directly above and under it: the same element whatever
    // the selection — before the ring is placed too — so the item holds it still as the ring moves, and the spill and the
    // lid it draws are the store's. Drawn with the grid's look and columns alone: what a share's cells are drawn with moves
    // with the rows, and moving these would draw every row again. Let go together past `EMPTY_LAYERS` kept — a long scroll
    // down a large record would keep one for every row it passed — each item then taking a new one as it is next drawn, so
    // drawn again once.
    const empties = useMemo(() => new Map<string, ReactNode>(),
        // eslint-disable-next-line react-hooks/exhaustive-deps -- what an empty layer is drawn with: each moved draws every one again
        [look, gridTemplate, selectionColumns.lead, onFillHandleDown, spills]);
    const emptyLayerOf = useCallback((row: number | undefined, above: number | undefined, below: number | undefined): ReactNode => {
        const place = row !== undefined ? `row ${row}` : `${above ?? ""}/${below ?? ""}`;
        const kept = empties.get(place);
        if (kept !== undefined) return kept;
        if (empties.size >= EMPTY_LAYERS) empties.clear();
        const node = (
            <SelectionLayer look={look} parts={undefined} gridTemplate={gridTemplate} lead={selectionColumns.lead} previews={NO_PREVIEWS}
                extent={undefined} onHandleDown={onFillHandleDown} spills={spills} row={row} above={row === undefined ? above : undefined}
                below={row === undefined ? below : undefined} />
        );
        empties.set(place, node);
        return node;
    }, [empties, look, gridTemplate, selectionColumns.lead, onFillHandleDown, spills]);
    // The header's layer: the lid over the body's first row, where the body begins with one — the rule under the header
    // is the rule over it — drawn only while nothing has scrolled under the header (the `gridSelection` recipe).
    const firstRow = rowSpace.rowOf[0] ?? -1;
    const headerLayer = useMemo(() => (
        <SelectionLayer look={look} parts={undefined} gridTemplate={gridTemplate} lead={selectionColumns.lead} previews={NO_PREVIEWS}
            extent={undefined} onHandleDown={onFillHandleDown} spills={spills} row={undefined} above={undefined} below={firstRow >= 0 ? firstRow : undefined} head />
    ), [look, gridTemplate, selectionColumns.lead, onFillHandleDown, spills, firstRow]);
    const layerOf = useCallback((r: number, fills: boolean, row: SheetRowValue | undefined): ReactNode => {
        const parts = geometry === undefined ? undefined : selectionParts(geometry, r, selectionColumns, fills, onRules);
        if (geometry === undefined || parts === undefined) {
            shares.delete(r);
            previewing.delete(r);
            return emptyLayerOf(r, undefined, undefined);
        }
        const from = Preview === undefined || parts.previews.length === 0 ? undefined : sourceOf?.get(r);
        // Where the row stands in the extent, which places its part of the extent's sides: none outside it.
        const first = geometry.extent?.t0;
        const top = first === undefined ? undefined : extentDown?.tops[r - first];
        const along: ExtentPlace | undefined = top === undefined || extentDown === undefined ? undefined : { from: top, reach: extentDown.reach };
        const key = `${selectionPartsKey(parts)}|${from ?? ""}|${along === undefined ? "" : `${along.from}/${along.reach}`}`;
        // A share showing coming values is kept with the others drawn with what the body holds; one showing none apart.
        const byRow = from === undefined ? shares : previewing;
        (from === undefined ? previewing : shares).delete(r);
        const kept = byRow.get(r);
        if (kept !== undefined && kept.key === key) return kept.node;
        let previews = NO_PREVIEWS;
        if (from !== undefined && Preview !== undefined) {
            // The row as letting go would leave it: its own cells, each the drag fills holding what it would write — a
            // cell the fill leaves as it is, locked or refused, shows none.
            const cells = new Map<string, SheetCellValue>(row?.cells ?? []);
            const metas = parts.previews.map((place) => {
                const meta = metaAt(r, place.c);
                const made = meta === undefined ? undefined : fillCellAt(from, r, place.c, meta);
                if (meta === undefined || made === undefined || !("cell" in made)) return undefined;
                cells.set(meta.key, made.cell);
                return meta;
            });
            const drawn: SheetRowValue = row !== undefined ? { ...row, cells } : { id: "", owned: false, locked: none, cells, lines: [], band: none, subRows: [] };
            previews = parts.previews.map((place, k) => {
                const meta = metas[k];
                return meta === undefined ? undefined : (
                    <Preview key={`preview${place.c}`} styles={styles} r={r} row={drawn} column={meta} c={place.c} columns={columns}
                        layout={hostLayout} registers={registers} driverColumn={driverColumn} linkCtx={linkCellCtx} wireCtxFor={wireContextAt} />
                );
            });
        }
        const node = (
            <SelectionLayer look={look} parts={parts} gridTemplate={gridTemplate} lead={selectionColumns.lead} previews={previews}
                extent={along} onHandleDown={onFillHandleDown} spills={spills} row={r} above={undefined} below={undefined} />
        );
        byRow.set(r, { key, node });
        return node;
    }, [geometry, selectionColumns, onRules, Preview, sourceOf, extentDown, shares, previewing, emptyLayerOf, spills, metaAt, fillCellAt, styles, columns,
        hostLayout, registers, driverColumn, linkCellCtx, wireContextAt, look, gridTemplate, onFillHandleDown]);
    const renderRow = useCallback((i: number): ReactNode => {
        const refusedOn = (id: string | undefined) => (id !== undefined && refusedId !== undefined && stringEqual(id, refusedId) ? refusedTurn : undefined);
        const item = body[i];
        if (item === undefined) return null;
        // Its place among the grid's rows (#860).
        const ariaRowIndex = ariaRowIndexOf(item, i, group !== undefined);
        // For an item that is no row — a run, a sub row, a proposal — the row directly above it, where the body holds a row
        // there: the part of the handle that reaches past that row falls on this item, which draws it; and the row directly
        // under it: what lies on the rule over that row — the top of a box beginning there, of a square on its top corner —
        // lies on this item's own rule, and this item draws it. A row's layer hears its own from the grid's store, by its
        // row (`SelectionSpills`), so a run landing beside it never draws it again (#1398, CL9).
        const prev = i > 0 ? rowSpace.rowOf[i - 1] ?? -1 : -1;
        const above = prev >= 0 ? prev : undefined;
        const next = rowSpace.rowOf[i + 1] ?? -1;
        const below = next >= 0 ? next : undefined;
        // A proposal under it (B§5.2): the proposal's dashed top is this item's own rule, under what its layer draws there.
        const nextItem = body[i + 1];
        const aboveProposal = nextItem !== undefined && nextItem.kind === "proposal";
        // A run of rows not drawn yet (#1398, CL2): an unloaded run, a stretch the lens reads, or a failed window.
        if (item.kind === "band" || item.kind === "failed") {
            return (
                <SheetRunRow styles={hostGrid?.runStyles ?? styles} band={item.kind === "band" ? item.band : undefined} failure={item.kind === "failed" ? item.failure : undefined}
                    loading={item.kind === "band" && runLoading(item.band)} gridTemplate={gridTemplate} columns={columns} rowPx={rowPx}
                    bandPx={group !== undefined ? bandPx : undefined} dense={size === "sm"} noun={rowsNoun} onRetry={retryRead} ariaRowIndex={ariaRowIndex}
                    // A host's grid (#1531): its lead's shape in the lead track, where it is laid out.
                    lead={hostGrid === undefined ? undefined : hostLayout.lead ? hostGrid.leadRun : null}
                    layer={emptyLayerOf(undefined, above, below)} />
            );
        }
        if (item.kind === "subRow") {
            return (
                <SheetSubRow
                    styles={styles}
                    subRowPx={subRowPx}
                    subRow={item.subRow}
                    parent={item.group.number}
                    index={item.index}
                    count={item.count}
                    gutterPx={gutterPx}
                    viewPx={viewPx}
                    membership={memberships[i]}
                    entering={arriving.has(`line:${item.lineId}`) ? Math.min(item.index, 8) : undefined}
                    ariaRowIndex={ariaRowIndex}
                    colCount={colCount}
                    layer={emptyLayerOf(undefined, above, below)}
                    aboveProposal={aboveProposal}
                    color={sheetColors.sub(item.group)}
                />
            );
        }
        if (item.kind === "proposal") {
            return (
                <SheetProposalRow
                    styles={styles}
                    columns={columns}
                    registers={registers}
                    driverColumn={driverColumn}
                    gridTemplate={gridTemplate}
                    rowPx={rowPx}
                    index={item.index}
                    number={item.number}
                    grouped={item.grouped}
                    cells={item.cells}
                    meta={item.meta}
                    picked={ui.gsel === item.index}
                    linkCtx={linkCellCtx}
                    onPick={onProposalPick}
                    onAccept={onProposalAccept}
                    onReject={onProposalReject}
                    ariaRowIndex={ariaRowIndex}
                    foldedGutter={folded}
                    layer={emptyLayerOf(undefined, above, below)}
                    aboveProposal={aboveProposal}
                />
            );
        }
        const r = rowSpace.rowOf[i] ?? -1;
        const inRangeRow = ui.selEnd !== null && r >= rect.r0 && r <= rect.r1;
        if (item.kind === "group") {
            if (group === undefined) return null;
            return (
                <SheetRowBoundary styles={styles} rowPx={bandPx} number={item.position + 1} resetKey={item.row}>
                <SheetGroupRow
                    styles={styles}
                    columns={columns}
                    registers={registers}
                    gridTemplate={gridTemplate}
                    bandPx={bandPx}
                    seam={seamsOn ? seamSide(i) : undefined}
                    onSeamEnter={onRowSeamEnter}
                    onSeamLeave={onSeamLeave}
                    insertPreview={insertPreview?.r === r ? insertPreview.kind : undefined}
                    insertSide={insertPreview?.r === r ? insertPreview.side : undefined}
                    r={r}
                    row={item.row}
                    sourceId={sourceId}
                    number={item.position + 1}
                    idPrefix={gridId}
                    ariaRowIndex={ariaRowIndex}
                    membership={memberships[i]}
                    draft={draftOf(item.row.id)}
                    refused={refusedOn(item.row.id)}
                    onDiscard={onRowDiscard}
                    group={group}
                    folded={item.folded}
                    count={item.count}
                    first={i === 0}
                    selC={!ui.ringless && ui.sel.r === r ? ui.sel.c : undefined}
                    range={inRangeRow ? rangeCols : undefined}
                    picked={wr !== null && r >= wr.r0 && r <= wr.r1}
                    mixed={bandMixed(r, wr !== null && r >= wr.r0 && r <= wr.r1)}
                    editor={edit !== null && edit.r === r ? editorAt : undefined}
                    onCellDown={onCellDown}
                    onCellDouble={onCellDouble}
                    onCellEnter={onCellEnter}
                    onRowPick={onRowPick}
                    onFold={onFold}
                    drop={dropOn ? rowDrop : undefined}
                    dropRow={dropOn ? dropText(item) : undefined}
                    movable={movesGroups && rowLockReason(item.row) === undefined}
                    foldedGutter={folded}
                    inserts={foldedInserts}
                    marks={marks?.get(item.row.id)}
                    color={sheetColors.group(item.row)}
                    layer={layerOf(r, false, item.row)}
                />
                </SheetRowBoundary>
            );
        }
        // A host draws the row (#1531): the Sheet's gestures, its cells' content and its editor, in the host's anatomy.
        if (hostGrid !== undefined) {
            const HostRow = hostGrid.Row;
            const real = item.kind === "real" ? item.row : undefined;
            return (
                <SheetRowBoundary styles={styles} rowPx={rowPx} number={item.position + 1} resetKey={real}>
                    <HostRow
                        styles={styles}
                        r={r}
                        row={real}
                        sourceId={sourceId}
                        columns={columns}
                        registers={registers}
                        driverColumn={driverColumn}
                        gridTemplate={gridTemplate}
                        layout={hostLayout}
                        rowPx={rowPx}
                        idPrefix={gridId}
                        ariaRowIndex={ariaRowIndex}
                        selC={!ui.ringless && ui.sel.r === r ? ui.sel.c : undefined}
                        // A range of more than one cell: one cell is no range, and keeps its own ring.
                        range={ranged && inRangeRow ? rangeCols : undefined}
                        editor={edit !== null && edit.r === r ? editorAt : undefined}
                        draft={real !== undefined ? draftOf(real.id) : undefined}
                        changes={real !== undefined ? changesOf(real.id, real) : undefined}
                        refused={refusedOn(real?.id)}
                        writable={canEdit && editingState.available}
                        linkCtx={linkCellCtx}
                        wireCtxFor={wireContextAt}
                        actions={rowActions}
                        color={real === undefined ? undefined : sheetColors.row(real)}
                        onCellDown={onCellDown}
                        onCellDouble={onCellDouble}
                        onCellEnter={onCellEnter}
                        layer={layerOf(r, true, real)}
                    />
                </SheetRowBoundary>
            );
        }
        const lg = item.group;
        // A line with sub rows: how many, and whether they hang under it now.
        const subRowCount = item.kind === "real" && lg !== undefined ? lg.row.lines[lg.index]?.subRows.length ?? 0 : 0;
        const subRowsOpen = subRowCount > 0 && nextItem !== undefined && nextItem.kind === "subRow" && item.kind === "real" && nextItem.lineId === item.row.id;
        return (
            <SheetRowBoundary styles={styles} rowPx={rowPx} number={lg !== undefined ? lg.number : item.position + 1} resetKey={item.kind === "real" ? item.row : undefined}>
            <SheetRow
                styles={styles}
                columns={columns}
                registers={registers}
                driverColumn={driverColumn}
                gridTemplate={gridTemplate}
                rowPx={rowPx}
                seam={seamsOn ? seamSide(i) : undefined}
                onSeamEnter={onRowSeamEnter}
                onSeamLeave={onSeamLeave}
                insertPreview={insertPreview?.r === r ? insertPreview.kind : undefined}
                insertSide={insertPreview?.r === r ? insertPreview.side : undefined}
                r={r}
                number={lg !== undefined ? lg.number : item.position + 1}
                idPrefix={gridId}
                ariaRowIndex={ariaRowIndex}
                first={i === 0}
                row={item.kind === "real" ? item.row : undefined}
                sourceId={sourceId}
                keys={rowKeys}
                group={lg}
                membership={memberships[i]}
                draft={item.kind === "real" ? draftOf(lg?.row.id ?? item.row.id, lg?.key) : undefined}
                // A row's own key: a line stands under its group's, which its band says.
                refused={item.kind === "real" && lg === undefined ? refusedOn(item.row.id) : undefined}
                onDiscard={item.kind === "real" ? onRowDiscard : undefined}
                linkCtx={linkCellCtx}
                wireCtxFor={wireContextAt}
                selC={!ui.ringless && ui.sel.r === r ? ui.sel.c : undefined}
                range={inRangeRow ? rangeCols : undefined}
                picked={wr !== null && r >= wr.r0 && r <= wr.r1}
                hit={item.kind === "real" && item.hit}
                editor={edit !== null && edit.r === r ? editorAt : undefined}
                fills={anchorR === r && ui.sugg !== null ? ui.sugg.fill : undefined}
                nextTargetC={nextTarget !== null && nextTarget.r === r ? nextTarget.c : undefined}
                hoverC={ui.hover !== null && ui.hover.r === r ? ui.hover.c : undefined}
                onCellDown={onCellDown}
                onCellDouble={onCellDouble}
                onCellEnter={onCellEnter}
                onRowPick={onRowPick}
                onTake={onTake}
                onFillRow={onFillRow}
                subRowCount={subRowCount > 0 ? subRowCount : undefined}
                subRowsOpen={subRowsOpen}
                onSubRows={onSubRows}
                noun={noun}
                entering={lg !== undefined && arriving.has(`group:${lg.row.id}`) ? Math.min(lg.index, 8) : undefined}
                drop={dropOn ? rowDrop : undefined}
                dropRow={dropOn ? dropText(item) : undefined}
                movable={item.kind === "real" && rowLockReason(item.row) === undefined && rowLockReason(lg?.row) === undefined && (lg !== undefined ? movesLines : movesRows)}
                foldedGutter={folded}
                inserts={foldedInserts}
                marks={item.kind === "real" ? marks?.get(lg !== undefined ? lineId(lg.row.id, lg.key) : item.row.id) : undefined}
                actions={rowActions}
                color={item.kind !== "real" ? undefined : lg !== undefined ? sheetColors.line(lg) : sheetColors.row(item.row)}
                layer={layerOf(r, true, item.kind === "real" ? item.row : undefined)}
                aboveProposal={aboveProposal}
            />
            </SheetRowBoundary>
        );
    }, [folded, foldedInserts, draftOf, memberships, seamsOn, seamSide, onRowSeamEnter, onSeamLeave, insertPreview, onRowDiscard, body, styles, runLoading, retryRead, rowsNoun, size, rowSpace, ui.selEnd, ui.sel, ui.sugg, ui.gsel, ui.hover, ui.ringless, rect, rangeCols, columns, registers, driverColumn, gridTemplate, rowPx, bandPx, subRowPx, gutterPx, viewPx, group, noun, wr, bandMixed, edit, editorAt, anchorR, nextTarget, onCellDown, onCellDouble, onCellEnter, onRowPick, onTake, onFillRow, onProposalPick, onProposalAccept, onProposalReject, onFold, onSubRows, linkCellCtx, wireContextAt, arriving, gridId, colCount, dropOn, rowDrop, movesGroups, movesLines, movesRows, marks, rowActions, hostGrid, hostLayout, changesOf, canEdit, editingState.available, refusedId, refusedTurn, ranged, sourceId, rowKeys, layerOf, emptyLayerOf, sheetColors]);
    return { renderRow, headerLayer };
}

/** What {@link useSheetRows} gives the parts after it. */
export type SheetRows = ReturnType<typeof useSheetRows>;
