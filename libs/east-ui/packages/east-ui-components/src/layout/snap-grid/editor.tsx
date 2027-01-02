/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The SnapGrid's editing canvas (#990) — the builder's page of tiles. Every
 * gesture is a draft of the shared editing session, which the history item at
 * the end of the canvas's toolbar undoes, redoes, discards and applies.
 *
 * The page is one tree of tiles and groups laid out to the canvas's room on a
 * px grid (#1962, `layout.ts`): measured before it paints — the room's width
 * and the height its frame gives it, each tile's content at its width — and
 * every node drawn at its box. Moves and card drops go through the shared drag
 * layer — pointer and keyboard pickup, the ⊘ veto, edge scrolling and the
 * announcements: the page is one continuous cell that names where a drag rests
 * — beside a node, on its nearest side; beside the page within 28 px of its
 * edge; on the page's empty room, beside the node nearest it (L11). That cell
 * is the page's whole room, never less: a page sized short of its room takes a
 * drop on the room beside it or under it, which lands beside the page and fills
 * that room, and an empty page takes one anywhere in its room. A card that
 * lands under a column of heights in px with no room left for it comes in
 * 240 px high (`landedTile`), never at its least height. A page of
 * no tiles draws the end zone over that room, which says what to do; a page
 * that holds a tile draws none, and gives the page the room it took. A
 * drop that would make a group the canvas cannot make (`edit.group` not given)
 * is refused. The three resize handles are the canvas's own, snapping a grid
 * cell at a time, live (L15): a resize lands nowhere. A resize is its pointer's (`followPointer`,
 * `../../pointer/`): that pointer's moves alone snap it, and it ends once —
 * landed by that pointer's release, or let go of, landing nothing, as the
 * browser takes the pointer back, as a mouse moves with its button no longer
 * held, as the window loses the page, and at Esc. The selection is the host's
 * bound `ui` state, or the canvas's own.
 *
 * The canvas is the builder's frame (#995), laid out by the shared
 * `BuilderFrame` (#1125): one toolbar across its width — the host's start
 * items, the grid chip and the time the source last confirmed an Apply; then
 * the width readout, the zoom, the history item, the design widths and the
 * host's end items — and under it the panes beside the canvas column, where
 * the selection bar names the selected tile over the grid panel. A pane is a
 * host renderer's (a pane the frame draws, or an element of its own), or the
 * value's East pane, placed as it is. The design width and the zoom are the
 * host's bound `view`, or the canvas's own.
 *
 * A row short of room folds on one ladder (#1229): the grid chip, the readout
 * and the saved time go, the widths fold to their icons, then the zoom folds
 * into one View chip as the widths hide — its menu holding Zoom out, the zoom
 * and Zoom in, then the widths as a choice of one — and last of the canvas's
 * own steps the value's start items go; a host's own items fold from
 * `SNAP_GRID_HOST_RANK`, and the history item last.
 *
 * A pane beside the canvas asks it for a change through the bound `ui`
 * (#996): a request for a node's width or height, the kind of either, a
 * group's direction or equal shares — a field of its entry, a copy of it, or an
 * entry to add below it (#1672, #1673) — is taken as one gesture, by the rules
 * the handles and drags keep (L15 to L17), and written back `none`. A screen asks it for an Apply through the bound `apply` (#998): the
 * canvas applies its drafts as its history item does, and answers under the
 * id asked once they land or cannot. The history shortcuts work anywhere in
 * the frame, the panes too.
 *
 * The keys: the arrows move the selection to the nearest tile that way; `[`
 * and `]` take a grid cell off the selected node's width and add one, `{` and
 * `}` its height; Delete removes a tile.
 *
 * A host's own sessions edited beside the tiles — a page's starting filters
 * (#1673) — join the canvas's under one history ({@link SnapGridJoined}): the
 * canvas's gestures and the host's are its steps, in the order they were made,
 * and the history item, its keys and a screen's Apply act on it; each session
 * keeps its banners, named. What edits them the host draws over the grid
 * (`head`), a band between the selection bar and the grid, outside the
 * canvas's zoom and keys. What the host says over the canvas — a mode it is
 * in, linking two tiles say — stands in the frame's banners slot after its
 * sessions' (`banners`), as every builder's banners do.
 *
 * In a frame of 560 px or narrower the canvas draws its phone form by itself
 * ({@link SnapGridPhoneCanvas}, `Studio Mobile Spec.md`): one column of tiles,
 * pick then place, the same session and gestures. Its toolbar is then the host's
 * items and the history; a host adds the page's head and Add a component through
 * `phone`, and its band over the grid stands under the page's head.
 *
 * At a design width under a phone's 480 px — a host's Mobile — or a room
 * narrower than the page's least width, the canvas lays the page out as one
 * column, as the page itself does there (L8): every tile the full width, in
 * reading order, its height given way to what it holds. A tile is selected and
 * edited there — its pane, its bar, up and down through the column — but its
 * sizes and its place are the wider layout's, which one column only stacks:
 * nothing drags or resizes, and a card lands only in an empty page's end
 * zone: a page that holds a tile takes no drop there.
 *
 * Its parts are drawn apart: a tile (`./editor-tile.tsx`), the drop cells
 * (`./editor-cells.tsx`) and the toolbar (`./editor-toolbar.tsx`).
 *
 * @packageDocumentation
 */


import {
    memo, useCallback, useEffect, useId, useImperativeHandle, useMemo, useRef, useState,
    type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent,
    type PointerEvent as ReactPointerEvent, type ReactNode, type Ref,
} from "react";
import { Box, useSlotRecipe, VisuallyHidden } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { library, type IconName } from "@fortawesome/fontawesome-svg-core";
import { fas, faCheck } from "@fortawesome/free-solid-svg-icons";
import { none, some, variant, type ValueTypeOf } from "@elaraai/east";
import type { SnapGrid } from "@elaraai/east-ui/internal";
import { EastChakraComponent } from "../../component";
import { getSomeorUndefined } from "../../utils";
import { parseCssSize } from "../../style/parse-size.js";
import { usePersistedState } from "../../hooks/usePersistedState.js";
import { keptRead, type KeptReader } from "../../platform/kept.js";
import { useSlotStyles } from "../../theme/slot-styles.js";
import { useTrackedEvaluation } from "../../reactive/index.js";
import type { ToolbarItem } from "../../toolbar/index.js";
import { BuilderFrame, type BuilderFramePane } from "../builder-frame/index.js";
import { NARROW_FRAME } from "../builder-frame/place.js";
import { escapeTakenWithin, layerOpen } from "../builder-frame/view-escape.js";
import { useContainerWidth } from "../../contracts/adaptive.js";
import { SnapGridPhoneCanvas, type SnapGridPhoneOptions, type SnapGridPlacing } from "./phone.js";
import { SnapGridPhoneIssues } from "./phone-issues.js";
import { historyToolbarItem } from "../../editing/history-item.js";
import { SessionBanners } from "../../editing/banners.js";
import type { HistoryAction, HistoryBarProps } from "../../editing/HistoryBar.js";
import type { EditHistory } from "../../editing/history.js";
import { historyShortcut } from "../../editing/shortcuts.js";
import type { EditIssue, EditSession } from "../../editing/session.js";
import { sessionErrorText, unsavedText } from "../../editing/messages.js";
import { useDragLayerOptional, useDragTarget, type DragEventValue, type DragMeta, type DragPayload, type DropVeto } from "../../dnd/drag-layer";
import { useIRCanDrop, type CanDropFn } from "../../dnd/ir-can-drop";
import { followPointer } from "../../pointer/follow-pointer.js";
import { useSnapGridEditing, type SnapGridEntryRef, type SnapGridJoined } from "./use-snap-grid-editing.js";
import { useSnapGridWords, type SnapGridWords } from "./messages.js";
import {
    LAYOUT_DEFAULTS, SNAP_GRID_CELL, SNAP_GRID_STACKED_BELOW, dropAt as dropAtLayout, find, landingOf, layoutPage, neighbourOf,
    pageArea, sizeAs, sizeBy, sizeTo, walk,
    type LayoutAxis, type LayoutDrop, type LayoutNode, type LayoutSize, type LayoutSizeKind, type PageLayout,
} from "./layout.js";
import { SNAP_GRID_GAP_PX, contentMeasured, layoutSize, sizeText, usePageLayout, type PageObserve, type PageRead, type SnapGridSizeValue } from "./page-layout.js";
import type { SnapGridEditorCell, SnapGridEditorValue } from "./index.js";
import { contentHeight, contentWidth, pageLetGo } from "./natural.js";
import { SnapGridGapCell, SnapGridGroupBox, SnapGridRowCell, dropOfCoord, type Hover, type SnapGridStyles } from "./editor-cells.js";
import { SnapGridTileBox, type ResizeKind, type SnapGridTileAction } from "./editor-tile.js";
import { useCanvasToolbar, type ViewState } from "./editor-toolbar.js";

// A tile's and a design width's icons are Font Awesome names from the data;
// register the free-solid set so they resolve by name (idempotent).
library.add(fas);

/** An Apply a host asks for, and the canvas's answer — the bound `apply`'s value. */
type ApplyState = ValueTypeOf<typeof SnapGrid.Types.ApplyState>;

/** A room a request's change of kind is measured in when the canvas draws one column: a desktop's. */
const DESKTOP_ROOM = { w: 1440, h: 900 };

/**
 * Why the drafts cannot land, in the canvas's words: the first issue the
 * session — or the history over it and its host's — holds, else its error,
 * else its status line: the stale source's, or the canvas's own when nothing
 * else says.
 */
function refusalOf<W>(session: EditSession<W> | EditHistory<W>, words: SnapGridWords): string {
    const readiness = session.readiness;
    const issues = readiness.type === "ready" ? session.issues : readiness.value;
    if (issues.length > 0) return issues[0]!.message;
    if (session.error !== undefined) return sessionErrorText(session.error, words);
    if (session.stale) return words.m.historyStatus({ status: "stale" });
    if (session.carrying) return words.m.historyStatus({ status: "carrying" });
    if (session.unsettled > 0) return words.m.applySettleFirst({ n: session.unsettled, count: words.number(session.unsettled) });
    const unsaved = unsavedText(session, words);
    if (unsaved !== undefined) return unsaved;
    return session.status === "idle" ? words.m.applyRefused() : words.m.historyStatus({ status: session.status });
}

/** A design width in whole px, when it is one — what the readout prints. */
function pxOf(width: string | undefined): number | undefined {
    const px = width === undefined ? undefined : /^(\d+(?:\.\d+)?)px$/.exec(width);
    return px ? Number(px[1]) : undefined;
}

/** A node's box as the recipe reads it, in the page's own px. */
const boxStyle = (box: { x: number; y: number; w: number; h: number }): CSSProperties => ({
    "--snap-grid-x": `${box.x}px`, "--snap-grid-y": `${box.y}px`, "--snap-grid-w": `${box.w}px`, "--snap-grid-h": `${box.h}px`,
} as CSSProperties);

// ============================================================================
// The canvas
// ============================================================================

/** Imperative canvas handle for host keyboard shortcuts (e.g. placing a palette card on Enter). */
export interface SnapGridEditorHandle {
    /** Places a palette card below the selected tile (or at the page's foot), selects it, and moves focus to it. */
    place(card: { readonly library: string; readonly key: string; readonly label?: string }): string | undefined;
}

/** Props of {@link SnapGridEditor}. */
export interface SnapGridEditorProps {
    /** Imperative handle for placing cards from a host palette. */
    editorRef?: Ref<SnapGridEditorHandle> | undefined;
    /** The canvas's value, its `editing` declared — a SnapGrid's, or one a host renderer builds. */
    value: SnapGridEditorValue;
    /** Storage key prefix for the session and the cells' content state. */
    storageKey: string;
    /** Items a host adds to the canvas's toolbar, before the history item. */
    toolbarItems?: ReadonlyArray<ToolbarItem | false | null | undefined> | undefined;
    /**
     * The host's own toolbar items, as React: `start` after the value's start
     * items, leading the row; `end` after the value's end items, closing it.
     */
    toolbar?: {
        start?: ReadonlyArray<ToolbarItem | false | null | undefined> | undefined;
        end?: ReadonlyArray<ToolbarItem | false | null | undefined> | undefined;
    } | undefined;
    /**
     * The panes beside the canvas, as React — in place of the value's: each a
     * pane the frame draws, or an element placed as it is ({@link BuilderFramePane}).
     */
    panes?: { start?: BuilderFramePane | undefined; end?: BuilderFramePane | undefined } | undefined;
    /** Draws a tile's content, as React — in place of its East content. */
    renderContent?: ((cell: SnapGridEditorCell) => ReactNode) | undefined;
    /** What a host says of the page on a phone, and does there ({@link SnapGridPhoneOptions}). The canvas's phone form needs none. */
    phone?: SnapGridPhoneOptions | undefined;
    /**
     * Told when the selected tile's Edit is pressed, with its key: the host
     * shows what edits what the tile shows (#1672). Omitted, the tile draws no
     * Edit.
     */
    onEdit?: ((key: string) => void) | undefined;
    /**
     * Over the grid: what the host draws there — what edits its own sessions,
     * a page's starting filters (#1673) — a band between the selection bar and
     * the grid, and on a phone under the page's head.
     */
    head?: ReactNode | undefined;
    /**
     * The host's own sessions under one history with the canvas's (#1673);
     * omitted, the canvas's session is its history.
     */
    joined?: SnapGridJoined | undefined;
    /**
     * What the host says over the canvas — a mode it is in, linking two tiles
     * say (#1673) — in the frame's banners slot under the toolbar, after its
     * sessions' banners; on a phone, in the footer with them.
     */
    banners?: ReactNode | undefined;
    /**
     * What the host does to the selected tile, by its key: on the tile's frame
     * beside Edit, Duplicate and Remove — a builder's actions there, never in a
     * menu of what the tile shows (#1673). Omitted, the tile draws its own.
     */
    tileActions?: ((key: string) => readonly SnapGridTileAction[]) | undefined;
    /**
     * Run key shared across consecutive host requests so multi-tile edits (such
     * as linking a visual and switching its leader's click) compose into a
     * single Undo step (#1963).
     */
    requestJoin?: string | undefined;
    /**
     * Formats a conflict card's value in the host's own words so nested tile
     * payloads read cleanly instead of raw AST structs (#1963).
     */
    conflictValue?: HistoryBarProps<SnapGridEntryRef>["conflictValue"] | undefined;
}

/** Kept design width and zoom when the host binds no view state (#1963). */
interface KeptView {
    readonly width?: string | undefined;
    readonly zoom?: number | undefined;
}
const NO_KEPT_VIEW: KeptView = {};
const readKeptView: KeptReader<KeptView> = keptRead.record<KeptView>({
    width: keptRead.optional(keptRead.string),
    zoom: keptRead.optional(keptRead.number),
});

/**
 * The SnapGrid's editing canvas — rendered for a SnapGrid whose `editing` is
 * declared (see the module docs).
 *
 * @param props - The value, its storage key and any host toolbar items
 * @returns The canvas
 */
export const SnapGridEditor = memo(function SnapGridEditor({ value, storageKey, toolbarItems, toolbar, panes, renderContent, phone: phoneOptions, onEdit, head, joined, banners: hostBanners, tileActions, editorRef, requestJoin, conflictValue }: SnapGridEditorProps) {
    const words = useSnapGridWords();
    const m = words.m;
    const recipe = useSlotRecipe({ key: "snapGrid" });
    const phoneStyles = useSlotStyles("snapGridPhone");
    const surfaceTag = getSomeorUndefined(value.surface)?.type ?? "card";
    const styles = useMemo(() => recipe({ variant: "tiles", surface: surfaceTag }) as SnapGridStyles, [recipe, surfaceTag]);
    const editing = useSnapGridEditing(value, storageKey, joined);
    const {
        session, subject, key: canvasKey, available, cells, tree, nodes, marks, creates, lands, move, add, size, turn, equal, remove, field, duplicate, insert,
        action: sessionAction,
    } = editing;

    // ── A phone's frame: the canvas's phone form, by itself at 560px and narrower ──
    // Hidden, as under a preview, it stays what it was: its tiles' state is kept.
    const widthRef = useRef<HTMLDivElement | null>(null);
    const frameWidth = useContainerWidth(widthRef);
    const wasPhone = useRef(false);
    const phone = frameWidth > 0 ? frameWidth <= NARROW_FRAME : wasPhone.current;
    wasPhone.current = phone;
    const [ownPlacing, setOwnPlacing] = useState<SnapGridPlacing | undefined>(undefined);
    const placing = phoneOptions?.onPlacing !== undefined ? phoneOptions.placing : ownPlacing;
    const onPlacing = phoneOptions?.onPlacing ?? setOwnPlacing;

    // ── When the source last confirmed an Apply ──────────────────────────
    // An Apply is confirmed when the session — or the history over it and its
    // host's — leaves `reconciling` for `idle`, heard from it itself, since
    // both can pass within one render; a Discard clears the time, as it clears
    // the drafts.
    const [savedAt, setSavedAt] = useState<Date | undefined>(undefined);
    // How many a Save carried: what a phone's band says once it lands (ST36).
    const carried = useRef(0);
    useEffect(() => {
        let was = subject.status;
        return subject.subscribe(() => {
            if (was !== "applying" && subject.status === "applying") carried.current = subject.pending;
            if (was === "reconciling" && subject.status === "idle") setSavedAt(new Date());
            was = subject.status;
        });
    }, [subject]);
    const action = useCallback((a: HistoryAction) => {
        if (a === "discard") setSavedAt(undefined);
        sessionAction(a);
    }, [sessionAction]);
    const cellOf = useMemo(() => new Map(cells.map((c) => [c.key, c] as const)), [cells]);
    const labelOf = useCallback((key: string) => nodes.get(key)?.label ?? key, [nodes]);
    // The page's tiles in reading order.
    const tileKeys = useMemo(() => {
        const out: string[] = [];
        walk(tree, (node) => { if (!("children" in node)) out.push(node.key); });
        return out;
    }, [tree]);

    // ── The selection — the host's bound state, or the canvas's own ─────
    const bound = value.ui.type === "some" ? value.ui.value : undefined;
    const readUi = useCallback(() => (bound === undefined ? undefined : bound.read()), [bound]);
    const { result: boundRead } = useTrackedEvaluation(readUi);
    const [ownSelected, setOwnSelected] = useState<string | null>(null);
    const boundUi = boundRead.ok ? boundRead.value : undefined;
    const held = bound === undefined ? ownSelected
        : boundUi !== undefined && boundUi.selected.type === "some" ? boundUi.selected.value : null;
    const selected = held !== null && cellOf.has(held) ? held : null;
    // A change a pane asks for (#996) — taken below, once the page is laid out.
    const request = boundUi !== undefined && boundUi.request.type === "some" ? boundUi.request.value : undefined;
    const select = useCallback((key: string | null) => {
        if (bound === undefined) {
            setOwnSelected(key);
            return;
        }
        try {
            bound.write({ selected: key === null ? none : some(key), request: none });
        } catch (err) {
            console.error("[SnapGrid] ui state write failed:", err);
        }
    }, [bound]);

    // ── What the live region says ────────────────────────────────────────
    const [said, setSaid] = useState("");
    // The same words twice are said twice: a trailing space makes them news.
    const announce = useCallback((text: string) => setSaid((prev) => (prev === text ? `${text} ` : text)), []);

    // ── The tiles' elements, for focus and measures ──────────────────────
    const tileEls = useRef(new Map<string, HTMLElement>());
    const register = useCallback((key: string, el: HTMLElement | null) => {
        if (el !== null) tileEls.current.set(key, el);
        else tileEls.current.delete(key);
    }, []);
    const focusTile = useCallback((key: string) => tileEls.current.get(key)?.focus(), []);

    // ── The design width and the zoom — the host's bound view, or the canvas's own (persisted across reloads) ──
    const viewBind = value.view.type === "some" ? value.view.value : undefined;
    const readView = useCallback(() => (viewBind === undefined ? undefined : viewBind.read()), [viewBind]);
    const { result: viewRead } = useTrackedEvaluation(readView);
    const { state: keptView, setState: setKeptView } = usePersistedState<KeptView>(`${storageKey}.view`, NO_KEPT_VIEW, readKeptView);
    const ownView = useMemo<ViewState>(() => ({
        width: keptView.width === undefined ? none : some(keptView.width),
        zoom: keptView.zoom === undefined ? none : some(keptView.zoom),
    }), [keptView]);
    const view: ViewState = viewBind === undefined ? ownView
        : viewRead.ok && viewRead.value !== undefined ? viewRead.value : { width: none, zoom: none };
    const setView = useCallback((next: ViewState) => {
        if (viewBind === undefined) {
            setKeptView({
                ...(next.width.type === "some" ? { width: next.width.value } : {}),
                ...(next.zoom.type === "some" ? { zoom: next.zoom.value } : {}),
            });
            return;
        }
        try {
            viewBind.write(next);
        } catch (err) {
            console.error("[SnapGrid] view state write failed:", err);
        }
    }, [viewBind, setKeptView]);
    const width = parseCssSize(getSomeorUndefined(view.width) ?? getSomeorUndefined(value.width));
    const zoom = getSomeorUndefined(view.zoom) ?? getSomeorUndefined(value.zoom) ?? 1;
    // The design width is the most the page lays out at: a narrower column
    // lays it out at the column's width, a wider one centres it at its own.
    const canvasStyle: CSSProperties = { ...(width !== undefined ? { maxWidth: width, marginInline: "auto" } : {}), ...(zoom !== 1 ? { zoom } : {}) };
    const widthPx = pxOf(width);

    // ── The page laid out to its room — a resize's page while one rests ──
    const [preview, setPreview] = useState<LayoutNode | null | undefined>(undefined);
    const drawn = preview !== undefined ? preview : tree;
    const canvasEl = useRef<HTMLDivElement | null>(null);
    const rowsEl = useRef<HTMLDivElement | null>(null);
    const endEl = useRef<HTMLDivElement | null>(null);
    const lastRoom = useRef<{ readonly whole: number; readonly h: number } | undefined>(undefined);
    const pageRef = useCallback((el: HTMLDivElement | null) => { rowsEl.current = el; }, []);
    const endRef = useCallback((el: HTMLDivElement | null) => { endEl.current = el; }, []);
    const needContent = useMemo(() => contentMeasured(drawn), [drawn]);
    const measure = useCallback((laid: PageLayout | null, readRoom: boolean): PageRead | undefined => {
        const canvas = canvasEl.current;
        const rows = rowsEl.current;
        if (phone || canvas === null || rows === null) return undefined;
        // Read the canvas's room with the page let go only on initial mount, tree/prop changes, or canvas resizes —
        // never on inner tile mutations, which would tear down scrollable viewports inside tiles (#1986).
        let whole: number;
        let h: number;
        if (readRoom || lastRoom.current === undefined) {
            const read = pageLetGo(rows, () => ({
                h: Math.max(0, canvas.clientHeight - (endEl.current?.offsetHeight ?? 0)),
                whole: canvas.clientWidth,
            }));
            whole = read.whole;
            h = read.h;
            if (widthPx !== undefined || whole > 0) lastRoom.current = { whole, h };
        } else {
            whole = lastRoom.current.whole;
            h = lastRoom.current.h;
        }
        const room = whole > 0 ? { room: { w: whole, h }, drawn: canvas.clientWidth } : { room: { w: widthPx ?? 0, h } };
        const measured = new Map<string, number>();
        if (laid !== null && !laid.column) {
            const need = contentMeasured(laid.root);
            walk(laid.root, (node) => {
                const frame = tileEls.current.get(node.key)?.firstElementChild;
                if (!(frame instanceof HTMLElement)) return;
                if (need.h.has(node.key)) {
                    const ch = contentHeight(frame);
                    if (ch > 0) measured.set(`${node.key}h`, ch + SNAP_GRID_GAP_PX);
                }
                if (need.w.has(node.key)) {
                    const cw = contentWidth(frame);
                    if (cw > 0) measured.set(`${node.key}w`, cw + SNAP_GRID_GAP_PX);
                }
            });
        }
        return { ...room, content: measured };
    }, [phone, widthPx]);
    const observe = useCallback((): PageObserve => {
        const contentEls: Element[] = [];
        for (const [key, tile] of tileEls.current) {
            if ((needContent.h.has(key) || needContent.w.has(key)) && tile.firstElementChild !== null) {
                contentEls.push(tile.firstElementChild);
            }
        }
        return { room: canvasEl.current, content: contentEls };
    }, [needContent]);
    const { layout, measured } = usePageLayout(phone ? null : drawn, measure, observe, { w: widthPx ?? 0, h: 0 });
    // One column (L8): a design width under a phone's, or a room narrower than the page's least width.
    const stacked = layout !== null ? layout.column : widthPx !== undefined && widthPx < SNAP_GRID_STACKED_BELOW;
    // What the drag layer's callbacks read — always this render's.
    const live = useRef({ tree, layout, stacked, measured });
    live.current = { tree, layout, stacked, measured };
    const tabStop = selected ?? tileKeys[0];

    // ── The drag surface ─────────────────────────────────────────────────
    const layer = useDragLayerOptional();
    const dragging = layer?.active ?? false;
    const ownId = useId();
    const surface = getSomeorUndefined(value.id) ?? `snap-grid${ownId}`;
    const canDropFn = useMemo(() => getSomeorUndefined(value.canDrop) as CanDropFn | undefined, [value.canDrop]);
    const irVeto = useIRCanDrop(canDropFn);
    // A drop that lands nowhere, beside itself, or that would make a group the canvas cannot make: the ⊘ stage. In one
    // column, only an empty page's end zone takes a drop. Then the host's word.
    const veto = useCallback<DropVeto>((event) => {
        const into = event.type === "add" ? event.value.into : event.type === "move" ? event.value.to : undefined;
        if (into !== undefined) {
            if (live.current.stacked && (into.row !== "" || into.slot !== "below")) return false;
            const drop = dropOfCoord(into);
            const moving = event.type === "move" && event.value.from.event.type === "some" ? event.value.from.event.value : undefined;
            if (drop === undefined || !lands(drop, moving)) return false;
        }
        return irVeto?.(event) ?? true;
    }, [irVeto, lands]);
    const nameOf = useCallback((drop: LayoutDrop | undefined): string => {
        if (drop === undefined) return "";
        return drop.edge ? m.pageEdge({ side: drop.side }) : m.besideTile({ side: drop.side, label: labelOf(drop.target) });
    }, [m, labelOf]);
    const onDrag = useCallback((event: DragEventValue, meta?: DragMeta): boolean => {
        if (event.type === "add") {
            const drop = dropOfCoord(event.value.into);
            // The page as it is laid out: where a card lands in a column that is full, its height is the room's to say (L13).
            const added = drop === undefined ? undefined : add({ library: event.value.from.library, key: event.value.from.key }, drop, live.current.layout ?? undefined);
            if (added === undefined) return false;
            announce(m.announceAdded({ label: meta?.label ?? event.value.from.key }));
            select(added);
            requestAnimationFrame(() => focusTile(added));
            return true;
        }
        if (event.type === "move") {
            const key = event.value.from.event.type === "some" ? event.value.from.event.value : undefined;
            const drop = dropOfCoord(event.value.to);
            if (key === undefined || drop === undefined || !move(key, drop)) return false;
            announce(`${labelOf(key)}, ${nameOf(drop)}`);
            requestAnimationFrame(() => focusTile(key));
            return true;
        }
        return false;
    }, [add, move, announce, m, select, focusTile, labelOf, nameOf]);
    useImperativeHandle(editorRef, () => ({
        place(card) {
            if (!available) return undefined;
            const { tree: now, layout: laid } = live.current;
            const belowSelected: LayoutDrop | undefined = selected !== null ? { target: selected, side: "below", edge: false } : undefined;
            const drop: LayoutDrop = now === null ? { target: "", side: "below", edge: true }
                : belowSelected !== undefined && lands(belowSelected) ? belowSelected
                    : { target: "", side: "below", edge: true };
            const added = add({ library: card.library, key: card.key }, drop, laid ?? undefined);
            if (added === undefined) return undefined;
            announce(m.announceAdded({ label: card.label ?? card.key }));
            select(added);
            requestAnimationFrame(() => focusTile(added));
            return added;
        },
    }), [available, selected, lands, add, announce, m, select, focusTile]);
    const target = useMemo(() => (available ? {
        id: surface,
        sources: [...value.sources],
        kinds: { add: creates, move: true },
        onDrag,
    } : null), [available, surface, value.sources, creates, onDrag]);
    useDragTarget(target);

    /** A client point in the page's own px: its boxes', through the zoom. */
    const pageAt = useCallback((x: number, y: number): { x: number; y: number } | undefined => {
        const rows = rowsEl.current;
        if (rows === null) return undefined;
        const rect = rows.getBoundingClientRect();
        const scale = rows.offsetWidth > 0 && rect.width > 0 ? rect.width / rows.offsetWidth : 1;
        return { x: (x - rect.left) / scale, y: (y - rect.top) / scale };
    }, []);
    const movingOf = (payload: DragPayload): string | undefined => (payload.kind === "event" ? payload.from.event : undefined);
    const dropAt = useCallback((x: number, y: number, payload: DragPayload): LayoutDrop | undefined => {
        const at = pageAt(x, y);
        if (at === undefined) return undefined;
        return dropAtLayout(live.current.layout, at.x, at.y, movingOf(payload));
    }, [pageAt]);
    // Where a keyboard drag rests across the page: each tile's left edge, then the page's right.
    const stops = useCallback((): readonly number[] => {
        const rows = rowsEl.current;
        const laid = live.current.layout;
        if (rows === null || laid === null || laid.column) return [];
        const rect = rows.getBoundingClientRect();
        const scale = rows.offsetWidth > 0 && rect.width > 0 ? rect.width / rows.offsetWidth : 1;
        const xs = new Set<number>();
        for (const [key, box] of laid.boxes) if (key !== laid.root.key) xs.add(Math.round(rect.left + (box.x + SNAP_GRID_GAP_PX) * scale));
        if (xs.size === 0) xs.add(Math.round(rect.left + 1));
        xs.add(Math.round(rect.right - 1));
        return [...xs].sort((a, b) => a - b);
    }, []);

    /** The element a node is drawn as: a tile, or a group's box. */
    const nodeEl = (key: string): HTMLElement | undefined => {
        const tile = tileEls.current.get(key);
        if (tile !== undefined) return tile;
        for (const el of rowsEl.current?.querySelectorAll<HTMLElement>("[data-snap-grid-group]") ?? []) {
            if (el.getAttribute("data-snap-grid-group") === key) return el;
        }
        return undefined;
    };
    const clearMarks = () => {
        const rows = rowsEl.current;
        if (rows === null) return;
        for (const t of rows.querySelectorAll("[data-snap-grid-insert]")) t.removeAttribute("data-snap-grid-insert");
        rows.removeAttribute("data-snap-grid-drop");
        rows.style.removeProperty("--snap-grid-stack-left");
        rows.style.removeProperty("--snap-grid-stack-width");
        rows.style.removeProperty("--snap-grid-stack-top");
    };
    /**
     * Mark what a drop where the drag rests would do: beside a node, the line at its edge; above or below one, the
     * line across it; at the page's top or foot, the line across the page; an empty page's end zone its own — or nothing, beside
     * itself, nowhere, or where the canvas cannot make the group it would.
     */
    const hover = useCallback<Hover>((el, drop, payload) => {
        const rows = rowsEl.current;
        if (rows === null || el === null) return;
        clearMarks();
        if (el !== rows) return;
        const moving = movingOf(payload);
        const { tree: now, layout: laid } = live.current;
        if (drop === undefined || landingOf(now, drop, moving).kind !== "place" || !lands(drop, moving)) {
            rows.setAttribute("data-snap-grid-drop", "none");
            return;
        }
        if (drop.side === "left" || drop.side === "right") {
            const key = drop.edge ? laid?.root.key : drop.target;
            rows.setAttribute("data-snap-grid-drop", "join");
            if (key !== undefined) nodeEl(key)?.setAttribute("data-snap-grid-insert", drop.side === "left" ? "before" : "after");
            return;
        }
        if (drop.edge) {
            // Under a page shorter than its room: the line across the room at the page's foot, where the drop lands.
            const page = laid === null || laid.column ? undefined : laid.boxes.get(laid.root.key);
            if (drop.side === "below" && laid !== null && page !== undefined && page.h < laid.area.h) {
                rows.setAttribute("data-snap-grid-drop", "stack");
                rows.style.setProperty("--snap-grid-stack-left", `${SNAP_GRID_GAP_PX / 2}px`);
                rows.style.setProperty("--snap-grid-stack-width", `${Math.max(0, Math.max(page.w, laid.area.w) - SNAP_GRID_GAP_PX)}px`);
                rows.style.setProperty("--snap-grid-stack-top", `${page.y + page.h}px`);
                return;
            }
            // An empty page: the line at its room's top, under the end zone.
            rows.setAttribute("data-snap-grid-drop", drop.side === "above" || now === null ? "before" : "after");
            return;
        }
        // Above or below a node: the line across it, at the gap's middle.
        const box = laid?.boxes.get(drop.target);
        if (box === undefined) return;
        rows.setAttribute("data-snap-grid-drop", "stack");
        rows.style.setProperty("--snap-grid-stack-left", `${box.x + SNAP_GRID_GAP_PX / 2}px`);
        rows.style.setProperty("--snap-grid-stack-width", `${Math.max(0, box.w - SNAP_GRID_GAP_PX)}px`);
        rows.style.setProperty("--snap-grid-stack-top", `${drop.side === "above" ? box.y : box.y + box.h}px`);
    }, [lands]);
    // A drag that ended leaves no mark behind.
    useEffect(() => {
        if (!dragging) clearMarks();
    }, [dragging]);

    // ── The resize handles — the canvas's own, each resize its pointer's ──
    // What lets go of the resize in flight, landing nothing; `undefined` while none is. One at a time: a new press lets
    // go of one whose end was never heard, as Esc does, and as the canvas going does.
    const dropResize = useRef<(() => void) | undefined>(undefined);
    useEffect(() => () => dropResize.current?.(), []);
    const onResizeStart = useCallback((e: ReactPointerEvent, key: string, kind: ResizeKind) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        e.preventDefault();
        const handle = e.currentTarget as HTMLElement;
        const rows = rowsEl.current;
        const { tree: base, layout: laid, measured: room } = live.current;
        if (rows === null || base === null || laid === null || laid.column) return;
        // The pointer's travel through the zoom, a grid cell at a time (L3, L15).
        const rect = rows.getBoundingClientRect();
        const scale = rows.offsetWidth > 0 && rect.width > 0 ? rect.width / rows.offsetWidth : 1;
        const x0 = e.clientX;
        const y0 = e.clientY;
        const snap = (d: number) => Math.round(d / scale / SNAP_GRID_CELL) * SNAP_GRID_CELL;
        let last: LayoutNode | null | undefined;
        let lastDx = 0;
        let lastDy = 0;
        const at = (ev: PointerEvent): LayoutNode | null | undefined => {
            const dx = kind === "height" ? 0 : snap(ev.clientX - x0);
            const dy = kind === "span" ? 0 : snap(ev.clientY - y0);
            if (dx === lastDx && dy === lastDy) return last;
            lastDx = dx;
            lastDy = dy;
            let next: LayoutNode | null = base;
            if (dx !== 0) next = sizeBy(base, key, "w", dx, laid);
            if (dy !== 0 && next !== null) {
                const across = next === base ? laid
                    : layoutPage(next, room.room, LAYOUT_DEFAULTS, (k, axis) => room.content.get(k + axis));
                if (!across.column) next = sizeBy(next, key, "h", dy, across);
            }
            return next === base ? undefined : next;
        };
        const onMove = (ev: PointerEvent) => {
            const next = at(ev);
            if (next === last) return;
            last = next;
            setPreview(next);
        };
        const finish = (commit: boolean) => {
            dropResize.current = undefined;
            setPreview(undefined);
            if (commit && last !== undefined) size(key, last);
        };
        dropResize.current?.();
        // The handle holds the pointer, so its cursor stands wherever the pointer goes. The resize follows the pointer at
        // the window (`followPointer`): its end is heard though the handle goes under it — the selection let go, the tile
        // drawn again — and no other pointer's move or lift over the handle is the resize's.
        handle.setPointerCapture?.(e.pointerId);
        const stop = followPointer(e, { move: onMove, up: () => finish(true), cancel: () => finish(false) });
        dropResize.current = () => {
            stop();
            finish(false);
        };
    }, [size]);

    // ── A change a pane asks for (#996, #1672) — one gesture, then written back ─
    useEffect(() => {
        if (request === undefined || bound === undefined) return;
        const { tree: now, layout: laid, measured: room } = live.current;
        const node = now === null ? undefined : find(now, request.key)?.node;
        const change = request.change;
        // A copy, and an entry added, is selected in its tile's place; any other change leaves the selection as it is.
        let selecting = bound.read().selected;
        // A change of kind keeps what the size measures: at the page as drawn, else — one column — a desktop's room.
        const measuredAt = (): PageLayout | undefined => {
            if (now === null) return undefined;
            if (laid !== null && !laid.column) return laid;
            const wide = layoutPage(now, DESKTOP_ROOM, LAYOUT_DEFAULTS, (k, axis) => room.content.get(k + axis));
            return wide.column ? undefined : wide;
        };
        // A size set (L17): of its own kind, its amount; of another, that kind at the amount given (L16). A content
        // size and a fill hold no amount.
        const setSize = (axis: LayoutAxis, asked: SnapGridSizeValue) => {
            if (now === null || node === undefined) return;
            const want: LayoutSize = layoutSize(asked);
            let next: LayoutNode | null = now;
            if (node[axis].kind !== want.kind) {
                const at = measuredAt();
                if (at === undefined) return;
                next = sizeAs(now, node.key, axis, want.kind, at);
            }
            if (next !== null && (want.kind === "share" || want.kind === "fixed")) next = sizeTo(next, node.key, axis, want.kind === "share" ? want.p : want.px);
            size(node.key, next);
        };
        const setKind = (axis: LayoutAxis, kind: LayoutSizeKind) => {
            const at = measuredAt();
            if (now === null || node === undefined || at === undefined) return;
            size(node.key, sizeAs(now, node.key, axis, kind, at));
        };
        if (node !== undefined) {
            switch (change.type) {
                case "width": setSize("w", change.value); break;
                case "height": setSize("h", change.value); break;
                case "widthAs": setKind("w", change.value.type); break;
                case "heightAs": setKind("h", change.value.type); break;
                case "direction": turn(node.key, change.value.type); break;
                case "equal": equal(node.key); break;
                case "field": field(node.key, change.value.name, change.value.value, requestJoin); break;
                case "duplicate": {
                    const copy = duplicate(node.key);
                    if (copy !== undefined) {
                        selecting = some(copy);
                        announce(m.announceDuplicated({ label: labelOf(node.key) }));
                    }
                    break;
                }
                case "add": {
                    const added = insert(node.key, change.value, requestJoin);
                    if (added !== undefined) {
                        selecting = some(added.key);
                        announce(m.announceAdded({ label: added.label }));
                    }
                    break;
                }
            }
        }
        try {
            bound.write({ selected: selecting, request: none });
        } catch (err) {
            console.error("[SnapGrid] ui state write failed:", err);
        }
    }, [request, bound, size, turn, equal, field, duplicate, insert, announce, m, labelOf, requestJoin]);

    // ── An Apply a screen asks for (#998) — the drafts applied, then answered ─
    const applyBind = value.apply.type === "some" ? value.apply.value : undefined;
    const readApply = useCallback(() => (applyBind === undefined ? undefined : applyBind.read()), [applyBind]);
    const { result: applyRead } = useTrackedEvaluation(readApply);
    const asked = applyRead.ok && applyRead.value !== undefined && applyRead.value.type === "asked" ? applyRead.value.value : undefined;
    useEffect(() => {
        if (asked === undefined || applyBind === undefined) return;
        let alive = true;
        let started = false;
        // Whether the Apply started here has returned. Until it has, a change
        // of the subject is one of the Apply's own steps — a history accepts
        // every session's drafts, telling its readers, before any session
        // sends — never a refusal.
        let sent = false;
        let answered = false;
        const answer = (state: ApplyState) => {
            answered = true;
            try {
                applyBind.write(state);
            } catch (err) {
                console.error("[SnapGrid] apply state write failed:", err);
            }
        };
        // At every change of the session — or of the history over it and its
        // host's: an Apply running is waited out; with no draft left, the
        // drafts landed; once, the drafts are applied as the history item
        // applies them — a request of unknown outcome retried; otherwise they
        // cannot land, and the canvas says why: one that could not start, or
        // the one started here, once it has returned.
        const step = () => {
            if (!alive || answered || subject.status === "applying" || subject.status === "reconciling") return;
            if (subject.pending === 0) {
                answer(variant("applied", asked));
            } else if (!started && (subject.status === "unknown" || subject.canApply)) {
                started = true;
                void subject.apply().finally(() => {
                    sent = true;
                    step();
                });
            } else if (!started || sent) {
                answer(variant("refused", { id: asked, reason: refusalOf(subject, words) }));
            }
        };
        const unsubscribe = subject.subscribe(step);
        step();
        return () => {
            alive = false;
            unsubscribe();
        };
    }, [asked, applyBind, subject, words]);

    const onRemove = useCallback((key: string) => {
        const label = labelOf(key);
        if (!remove(key)) return;
        announce(m.announceRemoved({ label }));
        select(null);
    }, [remove, announce, m, select, labelOf]);
    // A copy to its right, selected (#1672).
    const onDuplicate = useCallback((key: string) => {
        const label = labelOf(key);
        const copy = duplicate(key);
        if (copy === undefined) return;
        announce(m.announceDuplicated({ label }));
        select(copy);
        requestAnimationFrame(() => focusTile(copy));
    }, [duplicate, announce, m, select, labelOf, focusTile]);
    const onKeySelect = useCallback((key: string) => {
        select(key);
        announce(m.announceSelected({ label: labelOf(key) }));
    }, [select, announce, m, labelOf]);

    // A node's sizes in words, as the page lays it out: a fixed width, or a fixed height, that gave way to the room
    // says so (L7) — `240 px (200 now)`. A node just sized, which the page drawn does not hold yet, is its sizes alone.
    const sizesOf = (node: LayoutNode, laid: PageLayout | null = layout) => {
        const box = laid?.boxes.get(node.key);
        return {
            width: sizeText(node.w, words, box === undefined ? undefined : box.w - SNAP_GRID_GAP_PX),
            height: sizeText(node.h, words, box === undefined ? undefined : box.h - SNAP_GRID_GAP_PX),
        };
    };

    // ── The keyboard ─────────────────────────────────────────────────────
    // The history shortcuts, anywhere in the frame — a pane's controls too;
    // a key typed into a field, or one a pane took, stays its own.
    const onFrameKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
        if (e.defaultPrevented || dragging) return;
        const t = e.target as HTMLElement;
        if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable) return;
        const historyKey = historyShortcut(e);
        if (historyKey === undefined) return;
        e.preventDefault();
        action(historyKey);
    };
    const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
        // A drag carried by the keyboard takes the keys while it lasts.
        if (e.defaultPrevented || dragging) return;
        const t = e.target as HTMLElement;
        if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable) return;
        if (e.key === "Escape") {
            if (layerOpen() || escapeTakenWithin(e.nativeEvent, e.currentTarget)) return;
            // A resize in flight is let go of first, landing nothing: the selection stands.
            if (dropResize.current !== undefined) {
                e.preventDefault();
                dropResize.current();
                return;
            }
            if (selected === null) return;
            e.preventDefault();
            select(null);
            announce(m.announceCleared());
            return;
        }
        const tileEl = t.closest<HTMLElement>("[data-snap-grid-tile]");
        // A key pressed in a tile's content is the content's.
        if (tileEl !== null && tileEl !== t) return;
        const current = selected ?? tileEl?.getAttribute("data-snap-grid-tile") ?? undefined;
        const node = current !== undefined && tree !== null ? find(tree, current)?.node : undefined;
        switch (e.key) {
            case "ArrowLeft": case "ArrowRight": case "ArrowUp": case "ArrowDown": {
                const arrow = e.key === "ArrowLeft" ? "left" : e.key === "ArrowRight" ? "right" : e.key === "ArrowUp" ? "up" : "down";
                if (e.altKey) {
                    if (node === undefined || "children" in node || layout === null || layout.column || !available) return;
                    const neighbour = neighbourOf(layout, node.key, arrow);
                    const side = arrow === "up" ? "above" : arrow === "down" ? "below" : arrow;
                    const drop: LayoutDrop = neighbour !== undefined
                        ? { target: neighbour, side, edge: false }
                        : { target: "", side, edge: true };
                    if (!lands(drop, node.key) || !move(node.key, drop)) return;
                    e.preventDefault();
                    announce(`${labelOf(node.key)}, ${nameOf(drop)}`);
                    requestAnimationFrame(() => focusTile(node.key));
                    return;
                }
                const next = node === undefined || layout === null ? tileKeys[0] : neighbourOf(layout, node.key, arrow);
                if (next === undefined) return;
                e.preventDefault();
                select(next);
                focusTile(next);
                announce(m.announceSelected({ label: labelOf(next) }));
                return;
            }
            case "[": case "]": case "{": case "}": {
                // A grid cell off its width or its height, or one more (L15). In one column its sizes are the wider
                // layout's: the keys leave them.
                if (node === undefined || tree === null || layout === null || layout.column) return;
                e.preventDefault();
                const axis: LayoutAxis = e.key === "[" || e.key === "]" ? "w" : "h";
                const next = sizeBy(tree, node.key, axis, e.key === "]" || e.key === "}" ? SNAP_GRID_CELL : -SNAP_GRID_CELL, layout);
                if (next === tree || !size(node.key, next)) return;
                const sized = next === null ? undefined : find(next, node.key)?.node;
                if (sized !== undefined) announce(m.announceSize({ label: labelOf(node.key), ...sizesOf(sized, null) }));
                return;
            }
            case "Delete": case "Backspace":
                if (node === undefined || "children" in node) return;
                e.preventDefault();
                onRemove(node.key);
                return;
            default:
                return;
        }
    };

    // A click on the canvas itself clears the selection — never the click a drag ends with.
    const downAt = useRef<{ x: number; y: number } | null>(null);
    const onPointerDown = (e: ReactPointerEvent) => { downAt.current = { x: e.clientX, y: e.clientY }; };
    const onClick = (e: ReactMouseEvent) => {
        if ((e.target as HTMLElement).closest("[data-snap-grid-tile]") !== null) return;
        const d = downAt.current;
        if (d !== null && Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 4) return;
        if (selected !== null) select(null);
    };

    // Remember each tile's human-readable label across removals so conflicts on a removed tile name the tile, not its internal id (#1963).
    const rememberedLabels = useRef(new Map<string, string>());
    for (const cell of value.cells) {
        if (cell.label.type === "some") rememberedLabels.current.set(cell.key, cell.label.value);
    }
    for (const node of nodes.values()) {
        rememberedLabels.current.set(node.id, node.label);
        rememberedLabels.current.set(node.key, node.label);
    }
    const keyOfId = useCallback((id: string) => [...nodes.values()].find((n) => n.id === id)?.key, [nodes]);
    const onIssue = useCallback((issue: EditIssue) => {
        const key = keyOfId(issue.entry);
        if (key === undefined) return;
        select(key);
        focusTile(key);
    }, [select, focusTile, keyOfId]);
    // A tile as the page shows it, in the frame's banners and its conflicts' cards: its label — `Breakdown bars` — else its id.
    const tileWhere = useCallback((issue: EditIssue) => {
        const key = keyOfId(issue.entry);
        if (key !== undefined) return labelOf(key);
        return rememberedLabels.current.get(issue.entry) ?? issue.entry;
    }, [keyOfId, labelOf]);
    // An issue of the host's own session in the host's words (#1673); one of the canvas's by its tile.
    const where = useCallback((issue: EditIssue) => {
        const of = joined?.history.sourceOf(issue);
        const heldBy = of === undefined || of === canvasKey ? undefined : joined?.sessions.find((s) => s.key === of);
        return heldBy === undefined ? tileWhere(issue) : heldBy.where?.(issue) ?? issue.entry;
    }, [joined, canvasKey, tileWhere]);
    // On a phone an inspector pane the frame draws takes an Issues tab, which the second row's Issues opens (ST7, D9).
    const [phoneTab, setPhoneTab] = useState<string | undefined>(undefined);
    const hostEnd = panes?.end;
    const issuesDock = phone && hostEnd !== undefined && !("element" in hostEnd) ? hostEnd : undefined;
    const openIssues = () => { setPhoneTab("issues"); issuesDock?.onCollapsedChange?.(false); };
    const history = historyToolbarItem({ session: subject, words, editing: false, onAction: action, onIssue, where, conflictValue, onOpenIssues: issuesDock === undefined ? undefined : openIssues });

    // ── The toolbar: the host's start items, the canvas's own, the history item, the host's end items ──
    const items = useCanvasToolbar({
        value, storageKey, words, styles, phone, view, setView, width, widthPx, zoom, column: stacked, squeezed: layout?.squeezed ?? false,
        savedAt, history, toolbar, toolbarItems,
    });

    // ── The selection bar: the selected tile's icon, name and meta ──────
    const selectedCell = selected !== null ? cellOf.get(selected) : undefined;
    const selectedIcon = selectedCell !== undefined ? getSomeorUndefined(selectedCell.icon) : undefined;
    const selectedMeta = selectedCell !== undefined ? getSomeorUndefined(selectedCell.meta) : undefined;
    // A SnapGrid's own East panes draw themselves: each is placed as it is.
    const eastPaneStart = getSomeorUndefined(value.panes.start);
    const eastPaneEnd = getSomeorUndefined(value.panes.end);
    const paneStart: BuilderFramePane | undefined = panes?.start ?? (eastPaneStart !== undefined
        ? { element: <EastChakraComponent value={eastPaneStart} storageKey={`${storageKey}.pane.start`} /> } : undefined);
    const issuesCount = subject.unsettled + (subject.readiness.type === "ready" ? subject.issues.length : subject.readiness.value.length);
    const paneEnd: BuilderFramePane | undefined = issuesDock !== undefined ? {
        ...issuesDock,
        tab: phoneTab ?? issuesDock.tabs?.[0]?.key,
        onTabChange: setPhoneTab,
        tabs: [...(issuesDock.tabs ?? []), {
            key: "issues", label: m.phoneIssues(), count: words.number(issuesCount),
            body: <SnapGridPhoneIssues session={subject} nodes={nodes} words={words} where={where} conflictValue={conflictValue} />,
        }],
    } : panes?.end ?? (eastPaneEnd !== undefined
        ? { element: <EastChakraComponent value={eastPaneEnd} storageKey={`${storageKey}.pane.end`} /> } : undefined);

    // What the source holds of each tile's width: a width drafted away from it is a dirty value on a phone (ST16).
    const savedWidths = useMemo(() => new Map(value.cells.map((cell) => [cell.key, cell.width] as const)), [value.cells]);
    const savedHeights = useMemo(() => new Map(value.cells.map((cell) => [cell.key, cell.height] as const)), [value.cells]);
    const conflicted = useCallback((id: string) => session.conflicts.has(id), [session.conflicts]);
    const choose = issuesDock === undefined ? undefined : openIssues;
    // Each session's banners act on it alone (`EditHistory.actOn`), the host's named.
    const actOn = (key: string, a: HistoryAction) => {
        if (a === "discard") setSavedAt(undefined);
        joined?.history.actOn(key, a);
    };
    const sessionBanners = joined === undefined
        ? <SessionBanners session={session} words={words} onAction={action} where={tileWhere} onChoose={choose} />
        : (
            <>
                <SessionBanners session={session} words={words} onAction={(a) => actOn(canvasKey, a)} where={tileWhere} onChoose={choose} />
                {joined.sessions.map((heldBy) => (
                    <SessionBanners key={heldBy.key} session={heldBy.session} words={words} name={heldBy.name} where={heldBy.where} onAction={(a) => actOn(heldBy.key, a)} onChoose={choose} />
                ))}
            </>
        );
    // The host's own after its sessions'.
    const banners = <>{sessionBanners}{hostBanners}</>;

    // ── The page: every group's box, then every tile at its box — in one column, the tiles in reading order ──
    const guides = value.guides;
    // The page's box is its whole room, and more where the page is taller: a page sized short of its room — and an
    // empty one — takes a drop anywhere in the room (L11).
    const area = layout !== null ? layout.area : pageArea(measured.room, LAYOUT_DEFAULTS);
    const pageStyle: CSSProperties | undefined = phone || (layout !== null && layout.column) ? undefined : {
        "--snap-grid-w": `${Math.max(layout?.width ?? 0, area.w)}px`,
        "--snap-grid-h": `${Math.max(layout?.height ?? 0, area.h)}px`,
        "--snap-grid-ox": `${area.ox + SNAP_GRID_GAP_PX / 2}px`,
        "--snap-grid-oy": `${area.oy + SNAP_GRID_GAP_PX / 2}px`,
    } as CSSProperties;
    const groupBoxes: ReactNode[] = [];
    const tileBoxes: ReactNode[] = [];
    if (layout !== null) {
        walk(layout.root, (node) => {
            const box = layout.boxes.get(node.key);
            const style = layout.column || box === undefined ? undefined : boxStyle(box);
            if ("children" in node) {
                if (style === undefined) return;
                const isSelected = node.key === selected;
                groupBoxes.push(
                    <SnapGridGroupBox key={`group:${node.key}`} nodeKey={node.key} direction={node.dir} styles={styles} words={words} style={style}
                        selected={isSelected} badge={isSelected ? m.tileBadge({ label: labelOf(node.key), ...sizesOf(node) }) : ""}
                        sizable={available} onResizeStart={onResizeStart} />,
                );
                return;
            }
            const cell = cellOf.get(node.key);
            const info = nodes.get(node.key);
            if (cell === undefined || info === undefined) return;
            const sizes = sizesOf(node);
            tileBoxes.push(
                <SnapGridTileBox
                    key={node.key}
                    node={info}
                    cell={cell}
                    surface={surface}
                    styles={styles}
                    words={words}
                    storageKey={storageKey}
                    style={style}
                    name={m.tileName({ label: info.label, ...sizes })}
                    badge={m.tileBadge({ label: info.label, ...sizes })}
                    selected={node.key === selected}
                    tabStop={node.key === tabStop}
                    mark={marks.get(node.key)}
                    conflict={session.conflicts.has(info.id)}
                    movable={available && !stacked}
                    stacked={stacked}
                    fixedHeight={node.h.kind === "fixed" ? Math.max(node.h.px, node.least.h) : undefined}
                    auto={stacked ? node.h.kind !== "fixed" : node.h.kind === "content"}
                    onSelect={select}
                    onKeySelect={onKeySelect}
                    onResizeStart={onResizeStart}
                    onRemove={onRemove}
                    onDuplicate={onDuplicate}
                    onEdit={onEdit}
                    actions={node.key === selected ? tileActions?.(node.key) : undefined}
                    register={register}
                    renderContent={renderContent}
                />,
            );
        });
    }

    return (
        <Box
            ref={widthRef}
            css={styles.editor}
            data-snap-grid=""
            data-snap-grid-editor=""
            data-surface={surfaceTag}
            height={parseCssSize(getSomeorUndefined(value.height))}
            maxHeight={parseCssSize(getSomeorUndefined(value.maxHeight))}
        >
            <BuilderFrame storageKey={`${storageKey}.frame`} toolbar={items} start={paneStart} end={paneEnd} onKeyDown={onFrameKeyDown} phonePanel phoneViews
                banners={phone ? undefined : banners}
                footer={phone ? <>{banners}{savedAt !== undefined && subject.pending === 0 && carried.current > 0 && (
                    <Box css={phoneStyles.saved} role="status" data-snap-grid-saved-band=""><Box as="span" css={phoneStyles.savedCheck} aria-hidden><FontAwesomeIcon icon={faCheck} /></Box>{m.phoneSaved({ n: carried.current, count: words.number(carried.current) })}</Box>
                )}</> : undefined}>
                {phone ? (
                    <SnapGridPhoneCanvas tree={tree} nodes={nodes} cellOf={cellOf} savedWidths={savedWidths} savedHeights={savedHeights} selected={selected} select={select} available={available} conflicted={conflicted}
                        words={words} storageKey={storageKey} renderContent={renderContent} register={register} options={phoneOptions} placing={placing} onPlacing={onPlacing}
                        lands={lands} move={move} add={add} size={size} remove={onRemove} head={head} />
                ) : (
                <Box css={styles.column} data-snap-grid-main="">
                    <Box css={styles.selectionBar} data-snap-grid-selection="">
                        {selectedCell !== undefined ? (
                            <>
                                {selectedIcon !== undefined && (
                                    <Box as="span" css={styles.selectionIcon}><FontAwesomeIcon icon={["fas", selectedIcon as IconName]} /></Box>
                                )}
                                <Box as="span" css={styles.selectionName}>{selected === null ? "" : labelOf(selected)}</Box>
                                {selectedMeta !== undefined && <Box as="span" css={styles.selectionMeta}>{selectedMeta}</Box>}
                            </>
                        ) : (
                            <>
                                <Box as="span" css={styles.selectionEmpty}>{m.noSelection()}</Box>
                                <Box as="span" css={styles.selectionHint}>{m.noSelectionHint()}</Box>
                            </>
                        )}
                        {stacked && (
                            <Box as="span" css={styles.selectionStacked} data-snap-grid-stacked-note="">
                                {m.stackedReadout({ px: widthPx === undefined ? undefined : words.bare(widthPx) })}
                            </Box>
                        )}
                    </Box>
                    {/* What the host draws over the grid: outside the canvas's zoom, its keys and its clicks (#1673). */}
                    {head !== undefined && <Box css={styles.pageHead} data-snap-grid-head="">{head}</Box>}
                    <Box css={styles.viewport} onKeyDown={onKeyDown} onPointerDown={onPointerDown} onClick={onClick}>
                        <Box ref={canvasEl} css={styles.canvas} style={canvasStyle} role="group" aria-label={m.canvasLabel()} data-snap-grid-canvas=""
                            data-stacked={stacked ? "" : undefined}>
                            {/* The end zone: over an empty page's room, saying what to do; a page that holds a tile draws none. */}
                            {tree === null && <SnapGridGapCell surface={surface} veto={veto} styles={styles} words={words} hover={hover} endRef={endRef} />}
                            <SnapGridRowCell surface={surface} veto={veto} styles={styles} dropAt={dropAt} name={nameOf} hover={hover} stops={stops}
                                style={pageStyle} stacked={stacked} pageRef={pageRef}>
                                {/* The grid's cells under the page, a line a cell (L3). */}
                                {guides && !stacked && <Box css={styles.bands} aria-hidden data-snap-grid-bands="" />}
                                {groupBoxes}
                                {tileBoxes}
                            </SnapGridRowCell>
                        </Box>
                    </Box>
                </Box>
                )}
            </BuilderFrame>
            <VisuallyHidden role="status" aria-live="polite" aria-atomic="true" data-snap-grid-announce="">{said}</VisuallyHidden>
        </Box>
    );
});
