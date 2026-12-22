/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The pointer and the keyboard: the ring following a host's controlled selection; a press, a drag and a hover on a
 * cell, and a press released where it was pressed, which clicks its row (east-workspace#1727); the fill handle's drag
 * (east-workspace#1915); the grid's keys, the history's, ⏎ on an action cell, a phone's paging of the columns and the
 * machine's; and the clipboard.
 *
 * @packageDocumentation
 */

import { useCallback, useEffect, useMemo, useRef, type MouseEvent, type KeyboardEvent, type ClipboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { getSomeorUndefined, historyShortcut, takeKey } from "@elaraai/east-ui-components";
import { followPointer } from "@elaraai/east-ui-components/internal";
import { exportMatrix } from "./clipboard.js";
import { sheetReducer, selectionRect, type SheetEvent } from "./sheet-state.js";
import type { ActionCase } from "./actions/model.js";
import type { SheetActionHost } from "./actions/host.js";
import { pageWindow } from "./Pager.js";
import type { StripModel } from "./Strip.js";
import type { SheetDecode } from "./use-decode.js";
import type { SheetSession } from "./use-session.js";
import type { SheetBody } from "./use-body.js";
import type { SheetMachine } from "./use-machine.js";
import { searchesIn, type SheetEffects } from "./use-effects.js";
import type { SheetGestures } from "./use-gestures.js";

/** Where a press was: the box of what it pressed, on the page, as the press found it. */
interface PressBox {
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
}

/** What a press pressed, where it lies on the page as the press lands. */
function pressBoxOf(el: Element): PressBox {
    const b = el.getBoundingClientRect();
    return { left: b.left, top: b.top, right: b.right, bottom: b.bottom };
}

/** The action cells' calls as the sheet stands (#1475): made afresh each render, read through a ref by the one host. */
export interface SheetActionApi extends Omit<SheetActionHost, "subscribe" | "version"> {
    /** ⏎ on an action cell (K2). */
    enter: (r: number, key: string) => void;
    /** Take a case with its value at a cell — on a range down its column, every row of it (T8) — as one transaction (T1); `false` where a row may not take it. */
    take: (r: number, key: string, c: ActionCase, value: unknown) => boolean;
    /** Take a case with its value on rows, as one transaction. */
    takeOn: (rs: readonly number[], key: string, c: ActionCase, value: unknown) => boolean;
    /** The strip over an action (R2, R3), where it shows one. */
    strip: () => StripModel | undefined;
    /** What taking a case with a value would write, worded (F8). */
    consequence: (c: ActionCase, value: unknown) => string;
    /** Close the overlay (K6). */
    close: () => void;
    /** What taking a case with a value at a row would write, worded. */
    consequenceAt: (r: number, key: string, c: ActionCase, value: unknown) => string;
    /** What a case's form opens with at a row (F10). */
    initial: (r: number, key: string, c: ActionCase) => unknown;
}

/**
 * Turns the pointer, the keys and the clipboard into the machine's events (see the module docs).
 *
 * @param sheetDecode - The decoded columns, layout, callbacks, narrowing and row source
 * @param sheetSession - The store, the lens, the paging, the session and the rows
 * @param sheetBody - The body, the row space and the cells at each place
 * @param sheetMachine - The machine's context and dispatch
 * @param sheetEffects - The effect runner and what its effects reach
 * @param sheetGestures - The history's runner, the discard and the insertion
 * @returns The cells' and the grid's handlers
 */
export function useSheetInput(sheetDecode: SheetDecode, sheetSession: SheetSession, sheetBody: SheetBody,
    sheetMachine: SheetMachine, sheetEffects: SheetEffects, sheetGestures: SheetGestures) {
    const { columns, pagerColumns, phoneColumns, phoneFrame, selection, slotPx, words } = sheetDecode;
    const { dispatchStore, setBarClosedAt, store } = sheetSession;
    const { body, cellAt, rowAt, rowSpace } = sheetBody;
    const { clearJump, ctxRef, dispatch, uiRef, viewportRef } = sheetMachine;
    const { jumpBy, ringMoves, seekIntent, toolbarRef } = sheetEffects;
    const { onHistoryAction, onInsert } = sheetGestures;
    // ── Controlled selection (§3.14) ──────────────────────────────────────
    const controlledRowId = selection !== undefined ? getSomeorUndefined(selection.rowId) : undefined;
    const controlledLine = selection !== undefined ? getSomeorUndefined(selection.line) : undefined;
    const controlledKey = selection !== undefined ? getSomeorUndefined(selection.key) : undefined;
    const controlledR = useMemo(() => {
        if (controlledRowId === undefined) return undefined;
        const bi = body.findIndex((it) =>
            it.kind === "real"
                ? (it.group !== undefined ? it.group.row.id === controlledRowId && it.group.key === controlledLine : it.row.id === controlledRowId)
                : it.kind === "group" && it.row.id === controlledRowId && controlledLine === undefined);
        return bi >= 0 ? rowSpace.rowOf[bi] : undefined;
    }, [controlledRowId, controlledLine, body, rowSpace]);
    const controlledC = useMemo(
        () => (controlledKey === undefined ? undefined : columns.list.findIndex((c) => c.key === controlledKey)),
        [controlledKey, columns],
    );
    useEffect(() => {
        if (selection === undefined) return;
        if (controlledR === undefined && (controlledC === undefined || controlledC < 0)) return;
        const current = uiRef.current.sel;
        dispatch({ t: "select.set", r: controlledR ?? current.r, c: controlledC !== undefined && controlledC >= 0 ? controlledC : current.c });
    }, [selection, controlledR, controlledC, dispatch, uiRef]);

    // The action cells' calls as the sheet stands (#1475): ⏎ on an action cell asks them, and the action column makes them.
    const actionApi = useRef<SheetActionApi | undefined>(undefined);

    // ── Input ─────────────────────────────────────────────────────────────
    // A range drag is a press followed by pointer MOVEMENT; a mouseenter with
    // no movement (the sheet moved under a stationary pointer — a paged
    // window landing, a fill changing a row) never extends the range. The
    // drag is over as its button lifts, and as much when its lift is never
    // heard — let go off the window, or under another app: a move with the
    // button no longer held ends it, and so does the window losing the page,
    // so no range is left following a pointer that holds nothing (the rule
    // every gesture is held to, east-ui-components' `src/pointer/`).
    const pressed = useRef(false);
    const dragging = useRef(false);
    // Where the press in hand was — the box of the cell, or the row's number, it pressed, as the press found it — until
    // its button lifts (east-workspace#1727): a release inside it is a click there, wherever the pointer went between,
    // and whatever the press drew over it by then, which the release lands on instead — Details over a scrim, a phone's
    // bottom editor, a sticky line's row in its copy's place, the row drawn again under the key its committed edit gave
    // it. The machine says whether the press was one.
    const pressBox = useRef<PressBox | null>(null);
    useEffect(() => {
        const release = (at: { x: number; y: number } | undefined) => {
            const box = pressBox.current;
            if (box === null) return;
            pressBox.current = null;
            dispatch({ t: "cell.up", inside: at !== undefined && at.x >= box.left && at.x <= box.right && at.y >= box.top && at.y <= box.bottom });
        };
        // A lift never heard — a move with the button no longer held, the window losing the page — clicks nothing.
        const letGo = () => { pressed.current = false; dragging.current = false; release(undefined); };
        const up = (e: globalThis.MouseEvent) => {
            pressed.current = false;
            dragging.current = false;
            if (e.button !== 0) return;
            release({ x: e.clientX, y: e.clientY });
        };
        const move = (e: globalThis.MouseEvent) => {
            if ((e.buttons & 1) === 0) letGo();
            else if (pressed.current) dragging.current = true;
        };
        window.addEventListener("mouseup", up);
        window.addEventListener("mousemove", move);
        window.addEventListener("blur", letGo);
        return () => {
            window.removeEventListener("mouseup", up);
            window.removeEventListener("mousemove", move);
            window.removeEventListener("blur", letGo);
        };
    }, [dispatch]);
    /**
     * A gesture on the ring (#860): counted — a key's move past the rows read lands only if none came after it — and,
     * when it is no such move itself, it abandons one still on its way at once, the rows that move holds put back as
     * they were (#1398, CL10): a window landing after the gesture never draws its rows over the place the viewer is at.
     */
    const ringGesture = useCallback((seeks = false) => {
        ringMoves.current += 1;
        if (seeks || seekIntent.current === undefined || jumpBy.current !== "key") return;
        seekIntent.current = undefined;
        clearJump();
    }, [clearJump, jumpBy, ringMoves, seekIntent]);
    const onCellDown = useCallback((r: number, c: number, e: MouseEvent) => {
        if (e.button !== 0) return;
        e.preventDefault();
        pressed.current = !e.shiftKey;
        dragging.current = false;
        pressBox.current = pressBoxOf(e.currentTarget);
        ringGesture();
        // A press opens a phone's action bar again, wherever it was closed (SH9).
        setBarClosedAt(undefined);
        // The button's first press may be a click on the row; a double click's second is not (east-workspace#1727). A
        // press on the cell's value (`data-step-value`) steps a cell that steps in place, released there, and one beside it
        // selects it (east-workspace#1915) — but in a phone's frame, which draws no fill handle, where the whole cell is
        // its value, as wide as a finger's press.
        const at = e.target instanceof Element ? e.target.closest("[data-step-value]") : null;
        const value = phoneFrame || (at !== null && e.currentTarget.contains(at));
        // A press on a part of a cell that composes itself (east-workspace#1955) — a variant's case or value.
        const partEl = e.target instanceof Element ? e.target.closest("[data-variant-zone]") : null;
        const partAttr = partEl !== null && e.currentTarget.contains(partEl) ? partEl.getAttribute("data-variant-zone") : null;
        const part = partAttr === "tag" || partAttr === "value" ? partAttr : undefined;
        dispatch({ t: "cell.down", r, c, shift: e.shiftKey, click: e.detail <= 1, value, part });
    }, [dispatch, phoneFrame, ringGesture, setBarClosedAt]);
    const onCellDouble = useCallback((r: number, c: number) => { ringGesture(); dispatch({ t: "cell.dbl", r, c }); }, [dispatch, ringGesture]);
    const onCellEnter = useCallback((r: number, c: number) => dispatch({ t: "cell.enter", r, c, dragging: dragging.current }), [dispatch]);
    // The pointer leaving a host's grid (#1531): no cell is hovered, and its strip returns to the ring's cell.
    const onGridLeave = useCallback(() => dispatch({ t: "cell.leave" }), [dispatch]);
    const onRowPick = useCallback((r: number, e: MouseEvent) => {
        if (e.button !== 0) return;
        e.preventDefault();
        ringGesture();
        // A press on the row's number may be a click on the row (east-workspace#1727); a pick of its box comes as the
        // box's click, and ticks it — no press.
        const press = e.type === "mousedown";
        if (press) pressBox.current = pressBoxOf(e.currentTarget);
        dispatch({ t: "row.pick", r, shift: e.shiftKey, click: press && e.detail <= 1 });
    }, [dispatch, ringGesture]);
    // ── The fill handle (east-workspace#1915) ─────────────────────────────
    // A press on the handle begins a drag from the selection, its pointer followed at the window by the rule every
    // gesture is held to (east-ui-components' `followPointer`): the cells the pointer enters say the row it is over
    // (`cell.enter`), and its own pointer's release fills the rows it was dragged over; its pointer taken back, a mouse
    // let go where the window could not hear it, or the window losing the page, fill nothing. A drag the grid goes in the
    // middle of stops with it, and so does one a new press on the handle lets go of.
    const fillStop = useRef<(() => void) | undefined>(undefined);
    useEffect(() => () => fillStop.current?.(), []);
    const onFillHandleDown = useCallback((e: ReactPointerEvent<HTMLElement>) => {
        if (e.button !== 0) return;
        // No text is picked up on the way, and no cell under the handle hears the press: it is the handle's.
        e.preventDefault();
        e.stopPropagation();
        fillStop.current?.();
        ringGesture();
        dispatch({ t: "fill.start" });
        const end = (commit: boolean) => {
            fillStop.current = undefined;
            dispatch({ t: "fill.end", commit });
        };
        fillStop.current = followPointer(e, { up: () => end(true), cancel: () => end(false) });
    }, [dispatch, ringGesture]);
    const onTake = useCallback((key: string) => dispatch({ t: "fill.take", key }), [dispatch]);
    const onFillRow = useCallback(() => dispatch({ t: "fill.row" }), [dispatch]);
    const onProposalPick = useCallback((i: number) => dispatch({ t: "proposal.pick", i }), [dispatch]);
    const onProposalAccept = useCallback((i: number) => dispatch({ t: "proposal.take", i }), [dispatch]);
    const onProposalReject = useCallback((i: number) => dispatch({ t: "proposal.reject", i }), [dispatch]);
    // Every key the grid acts on goes no further than the Sheet (#1398): a printable key that starts an edit — `[` among
    // them — never reaches a shortcut of the page around it.
    const onKeyDown = useCallback((e: KeyboardEvent<HTMLDivElement>) => {
        if (store.ui.edit !== null) return;
        // While the fill handle is dragged no key but Esc acts (east-workspace#1915): the history's keys among them wait for
        // its end, which they would move the rows under.
        if (uiRef.current.fill !== null && e.key !== "Escape") return;
        if (e.altKey && e.key === "Insert") {
            takeKey(e); ringGesture(); onInsert("row", store.ui.sel.r, e.shiftKey ? "before" : "after"); return;
        }
        const meta = e.metaKey || e.ctrlKey;
        // The history keys every collection shares (#988).
        const historyKey = historyShortcut(e);
        if (historyKey !== undefined) {
            takeKey(e);
            ringGesture();
            onHistoryAction(historyKey);
            return;
        }
        // The browser's own clipboard keys become copy / paste events.
        if (meta && (e.key === "c" || e.key === "v" || e.key === "x" || e.key === "a")) return;
        // ⏎ on an action cell takes the offer's first case (K2): a button at once, a choice's Menu, a form's Popover. On a
        // locked row it takes none, and the machine says why (east-workspace#2079).
        const single = store.ui.selEnd === null || (store.ui.selEnd.r === store.ui.sel.r && store.ui.selEnd.c === store.ui.sel.c);
        if (e.key === "Enter" && !e.shiftKey && !meta && !e.altKey && single && !store.ui.ringless) {
            const r = store.ui.sel.r;
            const c = store.ui.sel.c;
            const at = ctxRef.current.kindAt(r, c) === "action" && ctxRef.current.lockedAt?.(r, c) !== true ? columns.list[c] : undefined;
            if (at !== undefined) {
                takeKey(e);
                actionApi.current?.enter(r, at.key);
                return;
            }
        }
        // On a phone's frame ← and → page the columns while the grid has the focus, the ring where it is (SH8.1, R4).
        if (phoneFrame && (e.key === "ArrowLeft" || e.key === "ArrowRight") && !e.shiftKey && !meta && !e.altKey) {
            takeKey(e);
            const frame = viewportRef.current?.frame;
            if (frame !== undefined && slotPx > 0) {
                const first = Math.round(frame.scrollLeft / slotPx);
                pageWindow(frame, slotPx, Math.max(0, pagerColumns.length - phoneColumns), first + (e.key === "ArrowRight" ? 1 : -1));
            }
            return;
        }
        const handled = ["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown", "Tab", "Enter", "F2", "Escape", "Backspace", "Delete"];
        const printable = e.key.length === 1 && !meta && !e.altKey;
        // ⌘F and ⌘/ are the grid's only where its toolbar holds somewhere for them, as it is laid out now — the key search,
        // else the rail's box. Where it holds neither — Search Records left out (#1889), and no box in the row — they are
        // the browser's: its own find.
        const toSearch = meta && (e.key === "/" || e.key === "f") && searchesIn(toolbarRef.current);
        // ⌘D fills the range down from its first row, or one row from the row above (east-workspace#1915).
        const fillsDown = meta && !e.altKey && !e.shiftKey && (e.key === "d" || e.key === "D");
        if (!handled.includes(e.key) && !printable && !toSearch && !fillsDown) return;
        // A Tab the sheet has no use for — the ring on the row's last column
        // (⇧: its first), nothing pending — is the browser's (#860): focus
        // leaves the grid, which is never a keyboard trap. So is a ⌘D that
        // fills nothing and says nothing: with no ring placed, over bands
        // alone, on the first row, with none above it, or on a sheet that
        // takes no edits. The reducer is pure, so asking it is free.
        if (e.key === "Tab" || fillsDown) {
            const probe = sheetReducer(uiRef.current, { t: "key", key: e.key, shift: e.shiftKey, meta, alt: e.altKey }, ctxRef.current);
            if (probe.state === uiRef.current && probe.effects.length === 0) return;
        }
        takeKey(e);
        const event: SheetEvent = { t: "key", key: e.key, shift: e.shiftKey, meta, alt: e.altKey };
        // A key that goes past the rows read again takes a move still on its way over (#1398): asked of the pure reducer.
        const seeks = seekIntent.current !== undefined
            && sheetReducer(uiRef.current, event, ctxRef.current).effects.some((fx) => fx.t === "seek.step" || fx.t === "seek.edge");
        ringGesture(seeks);
        dispatch(event);
    }, [dispatch, store.ui.edit, store.ui.sel.r, store.ui.sel.c, store.ui.selEnd, store.ui.ringless, columns, onHistoryAction, onInsert, ringGesture, phoneFrame, slotPx, pagerColumns, phoneColumns, ctxRef, seekIntent, toolbarRef, uiRef, viewportRef]);
    // A band never copies (G9): a whole-group selection copies its lines.
    const isBandRow = useCallback((r: number) => { const k = rowAt(r)?.kind; return k === "group"; }, [rowAt]);
    const onCopy = useCallback((e: ClipboardEvent<HTMLDivElement>) => {
        // With no ring placed, nothing is selected to copy (#1531).
        if (store.ui.edit !== null || store.ui.ringless) return;
        e.preventDefault();
        const rect = selectionRect(store.ui);
        e.clipboardData.setData("text/plain", exportMatrix(cellAt, columns.list, rect, words, isBandRow));
        let copied = 0;
        for (let r = rect.r0; r <= rect.r1; r++) if (!isBandRow(r)) copied += 1;
        dispatchStore({ t: "patch", patch: { msg: { id: "copied", rows: copied, cols: rect.c1 - rect.c0 + 1 } } });
    }, [store.ui, cellAt, columns, isBandRow, words, dispatchStore]);
    const onPaste = useCallback((e: ClipboardEvent<HTMLDivElement>) => {
        if (store.ui.edit !== null) return;
        const text = e.clipboardData.getData("text/plain");
        if (text === "") return;
        e.preventDefault();
        dispatch({ t: "clipboard.paste", text });
    }, [dispatch, store.ui.edit]);
    return {
        actionApi, onCellDouble, onCellDown, onCellEnter, onCopy, onFillHandleDown, onFillRow, onGridLeave, onKeyDown, onPaste,
        onProposalAccept, onProposalPick, onProposalReject, onRowPick, onTake, ringGesture,
    };
}

/** What {@link useSheetInput} gives the parts after it. */
export type SheetInput = ReturnType<typeof useSheetInput>;
