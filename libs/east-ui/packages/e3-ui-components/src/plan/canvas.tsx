/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Plan's canvas — the temporally-aligned composite canvas (`Plan Spec.md`
 * §6): decode, the one shared scale, the one controller, and the canvas's
 * composition (horizon brush / ruler / pinned rows / rows).
 *
 * It is the canvas of the `Plan` extension `@elaraai/e3-ui` declares (#1177,
 * #1191), and the main of the frame the Plan renders in (#1193,
 * `frame/index.tsx`): `<Plan>` returns its payload through that carrier, and
 * the Plan's renderer lays it out in its `BuilderFrame`. The canvas is a hook,
 * {@link usePlanCanvas}: it hands the frame main, and the facts the frame's
 * toolbar, banners and footer are drawn from (`root/chrome.ts`), so the canvas
 * draws no toolbar and no foot of its own. The event kinds' events land on the
 * canvas's own rows, read over the range it draws (#1192, #1541,
 * `root/events.ts`), with every kind's drafts in place: each kind is a session over its record, under
 * one history with `data`'s session (#1194, `edit/events.ts`), which the
 * frame's history item and banners follow. The event kinds' cards and elements
 * drag onto their rows, and an element back to the Backlog tab (#1196,
 * `edit/event-drag.ts`); an element its drafts changed wears the drafted look.
 *
 * Everything the canvas remembers between renders lives in ONE framework-free
 * controller (#815, `controller/`): the UI state machine, the paged source's
 * residency, the key search, the open element overlay, the scroll anchor. It
 * is created once per mount, the latest value reaches it through `setValue`
 * in a layout effect, and every part of the canvas subscribes to the slice of
 * its state it reads. Interactions are the controller's actions, and an action
 * runs its own effects — slice writes, the author's callbacks, page requests —
 * before it returns. What is left here is composition.
 *
 * The narrowing is one `Slice.bindRecords` (#1344, `root/sources.ts`): its
 * `rows` source gives the canvas its rows, paged from it — the rows the event
 * kinds land on among them (#1541); each event kind narrowed through a source
 * of its own reads its events through it. The rail is the frame's toolbar items
 * (`useRecordSlicesToolbarItems`); `brush` mounts as the 32px horizon band, in
 * main, the resolution as the WEEK/DAY segment, `summary` as the rail's
 * counts. The window is the sources' shared `range` (`root/window.ts`): every
 * source holding one holds it with the others — the axis seeds a canvas with
 * none — and the brush, the time navigator and the keys write each of them.
 * The canvas's rows never follow the dates: the `rows` source holds no window,
 * so the dates on screen never decide which rows are listed, and a slice with
 * no source holding the window leaves the canvas its own, which the same
 * gestures move. The period the window's columns take follows its range and
 * the plot's width — and where a reader shows nothing of what is in view at
 * that period, the canvas takes the finest coarser one that does, itself
 * (#1799, `root/fallback.ts`).
 *
 * The axis is one of three kinds (#631) — `time`, `number`, `ordinal` — and
 * every window read / write speaks the slice arm that kind maps to
 * (`axis.ts`): `datetime`, `float` / `integer`, or none (an ordinal list is
 * its own window). Every row's instants must ride the axis's arm; a row that
 * does not is a diagnostic ROW, never a misplacement.
 *
 * A failure stays where it happened (#811): a row that cannot be placed
 * renders in place as its diagnostic, a window whose read failed is a run of
 * its rows' placeholders that says so once, with Retry (#1398, CL11), and a
 * part that throws while rendering (a row's
 * plot, an overlay body, the expand render, the links layer) shows its own
 * one-line fallback. The frame's toolbar counts what it can — skipped rows, a
 * source or search failure, a truncated axis. Nothing a row or a source does
 * replaces the canvas.
 *
 * All eight row kinds render (`rows/*`); the drag-target role, element
 * clicks and the keyboard rungs are wired — the reducer's events and the
 * component's dispatches are a closed loop (#569). Every
 * element's popover, hover card and tooltip come from ONE overlay layer the
 * body delegates to (#816, `root/overlays.tsx`).
 *
 * The body is a TREEGRID (#819): every row, group band, links focus band and
 * window band is a `row` at its `aria-rowindex` (`root/grid.ts`), with ONE tab stop
 * roving between them, a keyboard map over rows and their elements
 * (`root/keyboard.ts`), a polite live region (`root/announce.tsx`), and words
 * for everything the canvas says only by shape or colour (`a11y.ts`).
 *
 * Every word the canvas says itself comes from ONE message table, and every
 * number and date it prints is in the locale (#820, `messages.ts` /
 * `words.ts`): react-aria's `I18nProvider` above the app sets the locale, and
 * `PlanMessagesProvider` overrides the words for a subtree.
 */

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FocusEvent, type KeyboardEvent, type ReactNode } from "react";
import { Box, VisuallyHidden, useSlotRecipe } from "@chakra-ui/react";
import { StringType, encodeBeast2For, equalFor, fromEastTypeValue, none, type PatchPath, type ValueTypeOf } from "@elaraai/east";
import { Plan, planKeys, type PlanPayloadType } from "@elaraai/e3-ui/internal";
import { printEventRef } from "../shared/schedule/event-ref.js";
import {
    getSomeorUndefined, optimiseMessages, useCoarsePointer, useContainerBelow, useDataStable, useDragLayerOptional, useFormatters, useLanding, useLandingStyles, usePersistedState,
    historyShortcut, takeKey, useSliceReactivity, useTrackedEvaluation,
    type EditHistory, type EditHistoryJoined, type EditIssue, type DragEventValue, type DragMeta, type HistoryAction,
} from "@elaraai/east-ui-components";
import {
    parseCssSize, DensityProvider, VirtualRows, VIRTUALIZE_UNBOUNDED_AT, getStore, kept as keptState, keptJson, recordSliceNoun, recordSliceRows,
    type RowsViewport,
} from "@elaraai/east-ui-components/internal";
import {
    PlanScaleContext, PlanDispatchContext, PlanCursorContext, PlanResolversContext, PlanGeometryContext,
    type PlanResolvers,
} from "./context.js";
import { NO_PLAN_COLUMNS, PlanColumnsContext, planColumnsWidth, type PlanColumn } from "./columns.js";
import { PLAN_COLUMN_WIDTHS, PLAN_GUTTER_VAR, planGeometry, planGeometryStyle, planGeometryVar } from "./geometry.js";
import { brushedRange, type HeldEnd } from "../shared/time/period.js";
import { PlanRunRow } from "./rows/RunRow.js";
import { PlanPartBoundary } from "./rows/PartBoundary.js";
import {
    axisBounds, axisNow, axisPeriods, axisResolutions, clampPeriodAnchor, clampPeriodRange, ordinalIndexOf, periodRangeOf,
} from "./axis.js";
import { withTickText, type PlanResolution } from "./scale.js";
import type { PlanEvent } from "./plan-state.js";
import type { PlanPart } from "./messages.js";
import {
    bodyItemKey, canvasRowsOf, derivePlan, entriesAreGroups, focusGatheredKeys, focusRoleCounts, indexRows, isGroupGrainTop, linkedRowKeys, pinnedRows, pxOf,
    rowHeight, rowItemKey, rowKeyOf, rowKeyWords, spansWindows, visibleRows,
    type PlanBand, type PlanBodyItem, type PlanRootValue, type PlanRowId, type PlanRowIndex, type PlanRowValue, type VisibleRow,
} from "./model.js";
import { bandElements } from "./use-plan-paging.js";
import type { PlanStanding, RowKey } from "./plan-state.js";
import { conflictPlaceOf, entryOf, usePlanEditing, type PlanEntryRef } from "./use-plan-editing.js";
import { timeInstant } from "./instant.js";
import { removePlanEvents, usePlanEventEditing } from "./edit/events.js";
import { lowerWord } from "../shared/schedule/words.js";
import { parseEventRef } from "../shared/schedule/event-ref.js";
import {
    NO_LINK_KINDS, NO_LINK_KINDS_READ, editableLinkKinds, kindLinkOf, kindLinks, linkFollowing, linkKindEdits, linkKindRecords, linkStepLabel, linkedEventKinds, linksOver,
    readLinkKinds,
    type PlanLinkEnd, type PlanLinkKindValue,
} from "./links/kinds.js";
import { NO_LINK_CHOICES, planToolsInForce, usePlanTools, type PlanToolsChrome } from "./links/connect.js";
import { connectVetoOf, type ConnectVetoFn } from "../shared/links/veto.js";
import { GutterHandle } from "../shared/gutter-handle.js";
import { clampGutter, gutterBounds } from "../shared/gutter-width.js";
import type { LinkChoice } from "../shared/held-tools.js";
import type { PlanLinkUnlink } from "./shell/LinksOverlay.js";
import { DraftedStanding } from "../shared/schedule/drafted-rows.js";
import { useDraftedRows } from "../shared/schedule/use-drafted-rows.js";
import { scheduleConflictValue } from "../shared/schedule/conflict-names.js";
import { scheduleIssueName, type ScheduleFollowing, type SchedulePoint } from "../shared/schedule/editing.js";
import { useOptimiseMarks } from "../shared/func/use-optimise-marks.js";
import { drawnKinds, usePlanEventDrag, type PlanConnecting, type PlanDropAnswer } from "./edit/event-drag.js";
import { createPlanVeto, type PlanCanDropFn } from "./edit/candidate.js";
import { PlanNarrow, PLAN_NARROW_BELOW } from "./narrow/index.js";
import type { PlanNarrowPaging } from "./narrow/demand.js";
import { LinksOverlay } from "./shell/LinksOverlay.js";
import { ConnectOverlay } from "./shell/ConnectOverlay.js";
import { labelBoxes, linkedElement, placedBeyond, planFocusLanes, ribbonBody, type LinkedElement, type RibbonBeyond } from "./shell/ribbon-layout.js";
import { useElementWidth } from "./use-element-height.js";
import type { PlanDiagnostics } from "./shell/Diagnostics.js";
import type { PlanTransport } from "./shell/transport.js";
import { retryPeriod, type PagedLoading } from "../shared/loading.js";
import {
    createPlanController, declaredCollapsedOf, declaredGrainOf, denseOf, elementRowsOf, planLevelDepths,
    type PlanController, type PlanFoldAnchor, type PlanReconcileModel, type PlanSnapshot,
} from "./controller/index.js";
import { planRowKeyText, planRowKeys } from "./controller/seek.js";
import { PlanControllerContext, useControllerSelector } from "./controller/react.js";
import { NOT_PERSISTED, persistedOf, type PlanPersisted } from "./persisted.js";
import { sameUiView, uiViewOf, useStableDerived, useStableVisible } from "./root/view.js";
import { PlanKnownTimeReader, createPlanWindowHold, heldKnownTime, restoredWindow, statedWindow, usePlanWindow } from "./root/window.js";
import { writePlanWindow } from "./controller/effects.js";
import { PLAN_ROW_SOURCES, planEventParts, planNouns, planPart, ROWS_SOURCE } from "./root/sources.js";
import {
    PlanEventsReader, createEventPlacings, eventReadRange, initialEventLead, usePlanEventRoot, type PlanEventLead, type PlanEventRows,
} from "./root/events.js";
import { cellKinds, createCellSpanStore, seriesKinds, shownCellSpan } from "./root/cells.js";
import { PlanBandCountsContext, PlanBandCountsReader, createBandCountsStore, createBandSpanStore, type PlanBandInView } from "./root/band-counts.js";
import { PlanBarStageContext, collectBarLegend, createBarStageStore } from "./rows/bar-stages.js";
import { PlanBarLegend } from "./shell/BarLegend.js";
import { landingTargetOf, readLandingOf, readPathOf, readResourceOf, resourceKeyOf, type PlanLandingValue } from "./root/landings.js";
import { scheduleCellId, type ScheduleCellSpan } from "../shared/schedule/cells.js";
import { sessionEntryRefusals } from "../shared/schedule/refusals.js";
import { NO_BREACHES, PlanBoundsReader, type PlanBreaches } from "./root/bounds.js";
import {
    PlanNestedReader, createNestedViewStore, nestedViewShown, usePlanNestedRoot, usePlanWholeRows,
    type PlanNestedFailure, type PlanNestedLead, type PlanNestedSpanRead, type SPAN_READING,
} from "./root/nested.js";
import { usePlanFallback } from "./root/fallback.js";
import { usePlanTree } from "./root/tree.js";
import { usePlanKeptRoot } from "./root/kept.js";
import { NONE_HIDDEN, drawnRowsOf, type PlanRowsHidden } from "./frame/hidden.js";
import { planConflictName } from "./frame/names.js";
import type { PlanCanvasParts, PlanSessionBanner } from "./root/chrome.js";
import { useHostBound } from "./root/host-bound.js";
import { PlanPlotWidthContext, createPlanPlotWidth } from "./root/plot-width.js";
import { usePlanExpand, usePlanFocus } from "./root/focus.js";
import { groupEndsOf, usePlanBody, usePlanRangeReport, usePlanScrollTarget } from "./root/body.js";
import { PlanFocusBandRow, PlanLaneBandRow, PlanStickyParent, renderPlanRow, type PlanRowContext } from "./root/rows.js";
import { PlanHeader } from "./root/Header.js";
import { usePlanCursorController } from "./root/cursor.js";
import { usePlanDropTarget } from "./root/drop.js";
import { PLAN_ELEMENT_SELECTOR, PlanOverlays, createOverlayAnchors, refOfElement, usePlanOverlayHandlers, type PlanRunTooltipContext } from "./root/overlays.js";
import { PlanGridContext, createRowPositions, gridPlaces, type PlanGridContextValue } from "./root/grid.js";
import {
    PLAN_WALK_SELECTOR, gridItemOf, planNavItems, planNavKey, plotElements, resolveNavIntent, rowWidgets,
    type PlanNavEdges, type PlanNavIntent, type PlanNavItem, type PlanNavMove, type PlanWaitKey,
} from "./root/keyboard.js";
import { PlanAnnouncer } from "./root/announce.js";
import { PlanWordsContext, useResolvedPlanWords } from "./words.js";
import type { PlanSearch } from "./use-seek.js";
import { usePlanRowsFind } from "./find.js";
import { FieldAskProvider, useFieldAsks } from "../shared/schedule/field-ask.js";
import { useSourceHidden } from "../shared/schedule/hidden.js";
import { useHiddenPick, type HiddenPicks } from "../shared/schedule/hidden-pick.js";
import { DROPPABLE_KINDS } from "./rows/BodyRow.js";
import { PlanEditContext, PlanEditStore, type PlanEditContextValue } from "./edit/store.js";
import { PlanTypingStore, type PlanTyping } from "./edit/typing.js";
import { originOf, unmoved, usePlanCarry, type PlanMoveRequest } from "./edit/use-carry.js";
import { PlanCarryAnnouncer } from "./edit/announce.js";
import { PlanSelectableContext, elementKeyOf, elementKeys, holdsElement, selectableOf } from "./rows/element-select.js";
import { rowEdits } from "./rows/element-lock.js";
import { lockText, useRecordLocks, type RowOrigin } from "../shared/lock.js";
import { PlanBoundedContext, PlanConflictCellsContext, PlanConflictedContext, PlanDraftedContext } from "./rows/element-draft.js";
import { PlanOptimisedContext, type PlanOptimisedMarks } from "./rows/element-optimise.js";
import { entryRowsByKey, landingNameByKey, rowValueAt, type PlanCanvasInspect } from "./root/inspect.js";
import { PLAIN_FUNC_BINDING, type FuncCallBound } from "../shared/func/use-func-call.js";
import { useOptimise } from "../shared/func/use-optimise.js";
import { optimiseLandedCounts } from "../shared/func/optimise-diff.js";
import { useOptimiseParts } from "../shared/func/optimise-parts.js";
import { scheduleOptimiseSessions } from "../shared/func/optimise-sessions.js";
import { optimiseSlice } from "../shared/func/optimise-slice.js";
import {
    landPlanOptimise, planMarksUnder, planOptimiseRequest, planOptimiseTypes,
    type PlanOptimiseRequest, type PlanOptimiseResult, type PlanOptimiseWindow, type PlanOptimised,
} from "./optimise.js";

type Styles = Record<string, Record<string, unknown>>;

export { type PlanRootValue, type PlanRowValue } from "./model.js";
export type { PlanCanvasParts, PlanChrome } from "./root/chrome.js";

// The Plan's memo compares CLOSURES too (#809, `frame/index.tsx`), while the
// pure-data derivations key on the value's DATA identity, so the root a
// closure-only change lets through swaps the callbacks without rebuilding the
// row model, the scale or the link graph.
const planRootDataEqual = equalFor(Plan.Types.Root);
const stringEqual = equalFor(StringType);

/** One event kind, as the Plan's payload carries it (#1190). */
type PlanEventKindValue = ValueTypeOf<typeof PlanPayloadType>["events"][number];

/** One of the library's tabs, as the Plan's payload carries it (#1195). */
type PlanLibraryTabValue = ValueTypeOf<typeof PlanPayloadType>["library"][number];

/** No event kinds: a Plan of `data` and `rows` alone. */
const NO_KINDS: readonly PlanEventKindValue[] = [];
/** No session joins the history beside the event kinds': a Plan whose `data` does not edit. */
const NO_JOINED: readonly EditHistoryJoined<PlanEntryRef>[] = [];
/** No series an event kind lands on: a Plan of `data` and `rows` alone. */
const NO_LANDINGS: readonly PlanLandingValue[] = [];
/** The event kinds' events before their first read: none placed. */
const NO_LEAD = initialEventLead();
/** No template held: every link drawn takes its fields' defaults. */
const NO_HELD_TEMPLATES: ReadonlyMap<string, string> = new Map();
/** No library tabs. */
const NO_TABS: readonly PlanLibraryTabValue[] = [];
/** No event kind has an event on the canvas. */
const NO_KINDS_DRAWN: ReadonlySet<string> = new Set();
/** The view waits for nothing: no run on its way, no row whose cells have not landed. */
const NOTHING_AWAITED: { readonly run: boolean; readonly cells: boolean } = { run: false, cells: false };
/** No row in view yet. */
const NO_ROWS_IN_VIEW: readonly PlanRowValue[] = [];
/** No resource of a series on the canvas. */
const NO_RESOURCE_ROWS: readonly PlanRowValue[] = [];
/** No refusal holding Save: a row that is none of `data`'s own, or a Plan whose rows save through no session. */
const NO_REFUSALS: readonly EditIssue[] = [];
/** No row waiting on a read. */
const NO_ROWS_WAITING: ReadonlySet<RowKey> = new Set();
/** No link ends read through their rows (#1438). */
const NO_LINK_ENDS: { readonly focus: string; readonly ids: readonly string[] } = { focus: "", ids: [] };
const NO_LINK_ROWS: ReadonlyMap<string, Uint8Array> = new Map();
/** No row wears the links control: a canvas that always draws its links has none to gather. */
const NO_LINKED_KEYS: ReadonlySet<string> = new Set();
/** No run of the optimiser has left anything on the canvas. */
const NO_OPTIMISED_MARKS: PlanOptimisedMarks = { ops: new Map(), ghosts: new Map(), lit: false };
/** No index of an event kind's source: a kind with none. */
const NO_INDEXES: readonly never[] = [];
/** No period a table cell zooms to: a Plan with no slice, which shows the one its range takes alone. */
const NO_ZOOMS: readonly PlanResolution[] = [];

/** Default gutter width (px, desktop — #1680's review, over the §8 sheet's 168). */
const GUTTER_W = 240;
/** The narrowest a drag takes the gutter (px), and the widest. */
const GUTTER_MIN = 168;
const GUTTER_MAX = 360;
/** The rows' columns: the gutter at the width its rule's drag writes (`--plan-gutter-w`), then the plot. */
const GUTTER_TEMPLATE = `var(${PLAN_GUTTER_VAR}) 1fr`;
/** The rows' columns where the Plan declares the right axis's rail (#1750): the gutter, the plot, then the rail. */
const RAIL_TEMPLATE = `var(${PLAN_GUTTER_VAR}) 1fr var(${planGeometryVar("railWidth")})`;

/**
 * The gutter's width the viewer dragged its rule to, as storage holds it: a finite number of pixels, else none.
 *
 * @param stored - What storage holds under the canvas's gutter key
 * @returns The width; `null` for none
 */
const keptGutter = (stored: unknown): number | null => (typeof stored === "number" && Number.isFinite(stored) ? stored : null);

/** The gutter's width as the CSS variable the rows' template and its rule read. */
const GUTTER_STYLE = (width: number): CSSProperties => ({ [PLAN_GUTTER_VAR]: `${width}px` } as CSSProperties);

/** The seam a root carries over rows paged beside their nested series index (#1438); `undefined` for one carrying none. */
const nestedSeamOf = (root: PlanRootValue) => (root.nested.type === "some" ? root.nested.value : undefined);

/** The tree seam a root carries for `Plan.series.tree`; `undefined` for non-tree Plans (or hand-crafted test fixtures). */
const treeSeamOf = (root: { readonly tree?: PlanRootValue["tree"] }) => (root.tree?.type === "some" ? root.tree.value : undefined);

/** Whether a vertical scroll container is the window itself. */
function isWindowTarget(target: HTMLElement | Window): target is Window {
    return (target as Window).window === target;
}

/** The nearest ancestor scrolling `el` vertically, or its window when none does. */
function verticalScrollerOf(el: HTMLElement): HTMLElement | Window {
    const doc = el.ownerDocument;
    const win = doc.defaultView ?? window;
    for (let p = el.parentElement; p !== null && p !== doc.body && p !== doc.documentElement; p = p.parentElement) {
        const overflowY = win.getComputedStyle(p).overflowY;
        if (overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") return p;
    }
    return win;
}

/** How far the scrolling viewport's top lies below `items`'s top edge. */
function offsetIntoRows(scroller: HTMLElement | Window, items: HTMLElement): number {
    const top = isWindowTarget(scroller) ? 0 : scroller.getBoundingClientRect().top + scroller.clientTop;
    return top - items.getBoundingClientRect().top;
}

/**
 * Whether the canvas draws an item now: its element mounted in the body.
 *
 * @param body - The canvas body
 * @param key - The item's key
 * @returns Whether its element is mounted
 */
function drawsItem(body: HTMLElement | null, key: string): boolean {
    return body !== null && Array.from(body.querySelectorAll("[data-plan-item]")).some((el) => el.getAttribute("data-plan-item") === key);
}

/** The key search's box, in the row or in its popover, and the icon it folds to: where a pick leaves the focus. */
const KEY_SEARCH_BOX = '[data-part="dataset-key-search"], [data-key-search="icon"]';

/** How many frames a pick's row is waited for before the hand-off gives up on it: about a second. */
const LAND_FRAMES = 60;

/** The canvas-wide keys (§11) — esc runs the one-rung ladder, `n` / `[` / `]`
 *  move the window, `g` cycles the grain. They work from anywhere in the
 *  canvas; the grid's own keys (`root/keyboard.ts`) come first. Every key the
 *  canvas acts on goes no further than the Plan (`takeKey`, #1398). */
const KEYS: Readonly<Record<string, PlanEvent>> = {
    Escape: { t: "key", key: "esc" },
    n: { t: "key", key: "n" },
    "[": { t: "key", key: "[" },
    "]": { t: "key", key: "]" },
    g: { t: "key", key: "g" },
};

/** The links layer, as its render-failure line names it (#811). */
const LINKS_LAYER: PlanPart = { kind: "linksLayer" };

const selectPaging = (s: PlanSnapshot) => s.paging;
const selectSeek = (s: PlanSnapshot) => s.seek;
const selectAnchor = (s: PlanSnapshot) => s.anchor;
const selectScroll = (s: PlanSnapshot) => s.scroll;
const NO_TREE_FOLDS = {
    collapsed: new Set<RowKey>() as ReadonlySet<RowKey>,
    standing: undefined as PlanStanding,
    overrides: new Map<RowKey, boolean>() as ReadonlyMap<RowKey, boolean>,
};
const sameTreeFolds = (
    a: { readonly collapsed: ReadonlySet<RowKey>; readonly standing: PlanStanding | undefined; readonly overrides: ReadonlyMap<RowKey, boolean> },
    b: { readonly collapsed: ReadonlySet<RowKey>; readonly standing: PlanStanding | undefined; readonly overrides: ReadonlyMap<RowKey, boolean> },
): boolean => a.collapsed === b.collapsed && a.standing === b.standing && a.overrides === b.overrides;

/**
 * Test-only render probe — lets "the canvas root did not render" be asserted
 * deterministically (#815): a selection renders the rows it moved and never
 * the root. `undefined` outside tests.
 */
let planRootRenderProbe: (() => void) | undefined;
/** Install (or clear) the test root render probe. Test use only. */
export function setPlanRootRenderProbe(fn: (() => void) | undefined): void {
    planRootRenderProbe = fn;
}

/**
 * Test-only probe of the controller each canvas mounts with — lets a controller's action be asked of a mounted Plan
 * whose way to it a fixture cannot build cheaply (a conflict's Go to, #1847). `undefined` outside tests.
 */
let planControllerProbe: ((controller: PlanController) => void) | undefined;
/** Install (or clear) the test probe of each canvas's controller. Test use only. */
export function setPlanControllerProbe(fn: ((controller: PlanController) => void) | undefined): void {
    planControllerProbe = fn;
}

/** What {@link usePlanCanvas} reads. */
export interface PlanCanvasArgs {
    /** The Plan root value. */
    value: PlanRootValue;
    /** Storage key prefix for persisting component state. */
    storageKey: string;
    /** Where the event kinds' events land on the root's own rows (#1192, #1541) — a Plan of event kinds' payload carries it. */
    events?: PlanEventRows | undefined;
    /** The ids the viewer hides in the library's Series tab (#1195): the event kinds' events leave out what they name. */
    hidden?: readonly string[] | undefined;
    /** What those ids hide of the Plan's own `rows`, which the canvas leaves out; `undefined` when they hide none. */
    rowsHidden?: PlanRowsHidden | undefined;
    /** The event kinds' slots (#1197): an element of theirs selects its event, as the Calendar's do (B15). */
    eventKinds?: readonly string[] | undefined;
    /** The library ids of the Plan's own panel tabs whose cards land on its rows (#1259) — its author's tabs'. */
    panel?: readonly string[] | undefined;
    /** The event kinds themselves (#1194): each edited in a session over its record, under one history with `data`'s. */
    kinds?: readonly PlanEventKindValue[] | undefined;
    /** The series the event kinds land on (#1541): what an event's resource is named by. */
    landings?: readonly PlanLandingValue[] | undefined;
    /** The library's tabs (#1196): the author's tabs' cards, which land on an event of their patch's kind. */
    tabs?: readonly PlanLibraryTabValue[] | undefined;
    /**
     * The app's optimiser (#1409, east-workspace#1622): its binding — which the Elara eye calls by name, with the event
     * kinds' unsaved edits as drafts of the records it lists; none, no eye.
     */
    optimise?: FuncCallBound | undefined;
    /** Whether the Plan's Autosave begins on, as its author says: its one history's choice begins there. */
    autosave?: boolean | undefined;
    /**
     * Whether the toolbar holds Search Records, as its author says (#1885): off, the toolbar holds no key search, over
     * the `rows` source or over rows paged straight from `data` (`seek`) — it seeks nothing, reads nothing of what hides
     * a row and asks e3 nothing. The seeks the canvas makes itself stay.
     */
    searchRecords?: boolean | undefined;
    /**
     * The link kinds (#1541, U10): each a kind of link over the app's record, its links drawn beside the root's own and
     * saved in a session of its own, under the one history; none, a Plan of the root's links alone.
     */
    linkKinds?: readonly PlanLinkKindValue[] | undefined;
    /** The Plan's veto over the link a Connect would draw (#1541, U10): told its kind and its two events; `undefined` for none. */
    canConnect?: ConnectVetoFn<PlanLinkEnd> | undefined;
    /** Hidden picks for the Plan's slice-backed event sources, keyed by source name (`HideSources`, #1904). */
    eventPicks?: HiddenPicks | undefined;
    /** When the links draw: `focused` (the default), those a links focus gathers; `always`, every one of the rows shown, with no focus and no row folded away. */
    links?: "focused" | "always" | undefined;
    /** The columns a host sets between the rows' names and their plots (`columns.tsx`); none, the names alone. */
    columns?: readonly PlanColumn[] | undefined;
    /** The ruler's caption over the names; left out, the active grain's name. */
    caption?: string | undefined;
    /** What an instant of the axis is said as, in the ruler and wherever the canvas says one; left out, the axis's own format. */
    tickText?: ((at: number) => string) | undefined;
}

/** No panel tab whose cards land on the rows. */
const NO_PANEL: readonly string[] = [];

/**
 * The Plan's canvas, for the frame it renders in (#1193): everything the
 * canvas keeps and derives, composed into main, and the facts the frame's
 * toolbar, banners and footer are drawn from — see the module docs. The
 * frame calls it once per render and places what it hands back.
 *
 * @param args - The root, its storage key, where the event kinds' events land, what the viewer hides, the panel's tabs whose cards land, the event kinds, the series they land on, the library's tabs, the optimiser, whether its Autosave begins on, and whether its toolbar holds Search Records
 * @returns The canvas's parts: its contexts, main, its declared bound, and its chrome's facts
 */
export function usePlanCanvas({
    value: hostValue, storageKey, events, hidden, rowsHidden, eventKinds, panel, kinds = NO_KINDS,
    landings = NO_LANDINGS, tabs = NO_TABS, optimise, autosave = false, searchRecords = true, linkKinds = NO_LINK_KINDS, canConnect, eventPicks,
    links: linksDraw = "focused", columns = NO_PLAN_COLUMNS, caption, tickText,
}: PlanCanvasArgs): PlanCanvasParts {
    planRootRenderProbe?.();
    // Changes identity on a DATA change only — read data fields through it,
    // callbacks through `value` (#809).
    const hostData = useDataStable(hostValue, planRootDataEqual);
    // The canvas's words (#820) — its locale and message table, resolved once
    // per change and handed to every part beneath it.
    const words = useResolvedPlanWords();

    // ── What survives a remount (#813) ────────────────────────────────────
    // Under the canvas's `storageKey`: the user's collapse toggles, the charts
    // they expanded, where a bounded frame's scroll rests, and the canvas's own
    // window while no source of its slice holds one (#1344) — kept as a range
    // (#1740): the period its columns take is worked out again as the canvas
    // opens. Never the selection — a transient act, and
    // restoring it would re-fire `onSelect`. The controller restores from it
    // once and writes through the latest handle. It is read as the canvas
    // mounts and never drawn from after: where the scroll rests is written each
    // time a scroll settles, and a canvas that held it as state drew itself —
    // its header, its toolbar and its footer — again at every wheel step's rest
    // (east-workspace#1776).
    const persistedAt = useMemo(() => keptState(storageKey, keptJson<PlanPersisted>(persistedOf)), [storageKey]);
    const [restored] = useState(() => persistedAt.read() ?? NOT_PERSISTED);
    const persistTo = useRef(persistedAt.write);
    useLayoutEffect(() => { persistTo.current = persistedAt.write; });
    // The window last shown while no source of the slice holds one (#1344): the render's and the effects'. It opens on
    // the canvas's own window the last session kept while the axis allows it, so the first paint draws it there. It
    // holds the plot's width too, and the period the window's columns take on it (#1740).
    const [windowHold] = useState(() => createPlanWindowHold(restoredWindow(restored.window, hostValue, PLAN_ROW_SOURCES)));
    // Whether the canvas draws its wide layout, as this render lays it out (#1847): only there are the windows of lean
    // rows made under the folds — the narrow layout's cards walk every row a group nests. Read as the controller asks.
    const wideNow = useRef(true);

    // ── The controller — once per mount (#815) ────────────────────────────
    const [controller] = useState(() => createPlanController({
        grain: declaredGrainOf(hostValue),
        collapsed: hostValue.rows.type === "inline" ? declaredCollapsedOf(canvasRowsOf(hostValue.rows.value)) : [],
        restored,
        persist: (next) => persistTo.current(next),
        // A bound interaction state (#824) — the host's from the first frame,
        // and written from outside through the state store.
        ui: getSomeorUndefined(hostValue.ui),
        subscribeUi: (listener) => getStore().subscribe(listener),
        windowHold,
        wide: () => wideNow.current,
    }));
    useLayoutEffect(() => { planControllerProbe?.(controller); }, [controller]);
    // What the live region speaks in (#820) — handed over before anything can
    // be said.
    useLayoutEffect(() => { controller.setWords(words); }, [controller, words]);
    const paging = useControllerSelector(controller, selectPaging);

    // ── The narrowing and the scale ───────────────────────────────────────
    // The slice and the scale every row positions against — read from the
    // host's root, which the drafted and composed roots below share them
    // with (#1344): the sources holding the window, the `rows` source, and
    // each event kind narrowed through its own. The canvas's rows' source, the
    // `rows` source, never holds the window.
    const { chrome: slices, windowParts, lead: windowLead, affordances, scale: axisScale, error: windowError, periodState } = usePlanWindow(hostValue, hostData, words, windowHold, PLAN_ROW_SOURCES);
    // Its instants said in the host's own text, where it gives one.
    const scale = useMemo(() => (axisScale === undefined || tickText === undefined ? axisScale : withTickText(axisScale, tickText)), [axisScale, tickText]);
    // A date the time navigator picks moves the window as the brush and the keys do: the sources', else the canvas's own.
    const moveWindow = useCallback((min: number, max: number) => writePlanWindow(windowParts, min, max, windowHold, hostData.axis), [windowParts, windowHold, hostData.axis]);
    const pickPeriodDate = useCallback((dateMs: number) => {
        if (periodState === undefined) return;
        const bounds = axisBounds(hostData.axis);
        const clampedDate = clampPeriodAnchor(dateMs, bounds);
        const clamped = clampPeriodRange(periodRangeOf(clampedDate, periodState.active), bounds);
        if (clamped === undefined) return;
        const [from, to] = clamped;
        const nextAnchor = Math.max(from, Math.min(to - 1, clampedDate));
        windowHold.setPeriod(periodState.active, nextAnchor, from, to);
        if (windowParts.length > 0) writePlanWindow(windowParts, from, to, windowHold, hostData.axis);
    }, [periodState, hostData.axis, windowHold, windowParts]);
    const periodMode = useMemo(
        () => (periodState === undefined ? undefined : { active: periodState.active, anchor: periodState.anchor, pickDate: pickPeriodDate }),
        [periodState, pickPeriodDate],
    );
    const rowsPart = useMemo(() => planPart(slices, ROWS_SOURCE), [slices]);
    const eventParts = useMemo(() => planEventParts(slices, kinds), [slices, kinds]);
    // Each event kind's Save notice counts what leaves its own source's narrowing.
    const eventSlices = useMemo(() => eventParts.map(({ part }) => part), [eventParts]);

    // ── The editing session (#880) ────────────────────────────────────────
    // Every dropped card, move and resize is a DRAFT of the entry its row
    // came from, and the canvas draws the ROOT WITH THE DRAFTS IN PLACE —
    // derived again, so a draft looks exactly as Save will leave it.
    // Everything below reads that root: `value` and `data` are the drafted
    // pair.
    // A row's name, for a transaction's label — read off the canvas below.
    const indexRef = useRef<PlanRowIndex | undefined>(undefined);
    /** Each resource's landing row the canvas holds, as the latest render made them: what a drag names an event's row by. */
    const resourceRowsRef = useRef<{ readonly byRef: ReadonlyMap<string, PlanRowValue> } | undefined>(undefined);
    // The key of an entry of `data` in words, as the latest render's root names them: what a row not at hand is named by,
    // worked out as it is said.
    const hostDataNow = useRef(hostData);
    hostDataNow.current = hostData;
    const rowKeyText = useCallback((key: string) => planRowKeyText(hostDataNow.current)(key), []);
    const labelOf = useCallback(
        (key: RowKey) => indexRef.current?.byKey.get(key)?.gutter.label ?? rowKeyWords(key, rowKeyText), [rowKeyText]);
    // The session's entries are `data`'s: inline, the root's own rows; paged,
    // the rows the source's elements placed — never a fixed block's. The event
    // kinds' events joined into them below are their own records' (#1541).
    const sourceRows = useMemo(
        () => (hostData.rows.type === "inline" ? canvasRowsOf(hostData.rows.value) : elementRowsOf(paging)),
        [hostData.rows, paging]);
    // Each of them by its key, and the entry it came from: what the inspector reads a row's refusals by (#1541, U5).
    const sourceEntries = useMemo(() => {
        const out = new Map<RowKey, string>();
        for (const row of sourceRows) {
            const at = entryOf(row.id);
            if (at !== undefined) out.set(row.key, at);
        }
        return out;
    }, [sourceRows]);
    // Its gestures are steps of the Plan's one history once it holds the
    // session beside the event kinds' (#1194): the history is this render's,
    // read when a gesture lands.
    const historyRef = useRef<EditHistory<PlanEntryRef> | undefined>(undefined);
    // Over rows read lean beside their nested series index (#1438), a gesture drafts each row it touches read whole.
    const whole = usePlanWholeRows(hostData.nested.type === "some" ? hostData.nested.value : undefined);
    const editing = usePlanEditing({
        value: hostValue, data: hostData, rows: sourceRows, origin: paging.origin, storageKey, labelOf, history: historyRef, whole,
        entryOf: controller.entryOf, landedAt: controller.landedAt,
    });

    // ── The event kinds' editing (#1194) ──────────────────────────────────
    // A session per event kind over its record, under one history with
    // `data`'s session: Undo and Redo in gesture order whatever the source,
    // Discard of every one, Save per source. A kind read a window at a time
    // reads a gesture's event where the canvas reads its rows (#1199).
    const joined = useMemo(
        () => (editing.enabled ? [{ key: editing.historyKey, session: editing.session }] : NO_JOINED),
        [editing.enabled, editing.historyKey, editing.session]);
    const eventRange = useMemo(() => eventReadRange(scale), [scale]);
    // The event kinds' events as last read (#1192): read by a component of their own below, which hands them over as they move.
    const [readLead, setLead] = useState<PlanEventLead | undefined>(undefined);
    const lead = readLead ?? NO_LEAD;
    // A kind read by its cells (#1039) finds a gesture's event in the rows its cells hold, as the gesture runs.
    const heldCells = useRef(lead.cells?.held);
    heldCells.current = lead.cells?.held;
    // The cells the reader gives a kind read a window at a time — its series index's, or its window's own rows — stand at
    // the revision they were read at (#1039, #1599): what each Save lands of such a kind draws as the Save left it, over
    // cells read before the commit, until they are read again.
    const drawsLanded = useMemo(() => new Set(cellKinds(kinds)), [kinds]);
    // A new event whose made key another Save took goes on under the next its session makes (#1583) — two planners who
    // each duplicate one event, or drop one template, are given the same key. A link of the list built in code names
    // events the record holds, so nothing drafted names such an event by its key. The drafted link of a link kind edited
    // here may: an event of a kind its ends name keeps the key made for it, as a Schematic's item does, until the rows
    // that name one another are re-keyed together (#1609). A kind read only drafts no link, and keeps no event's key.
    const rekeys = useMemo(() => {
        const named = linkedEventKinds(linkKinds);
        return new Set(kinds.map((kind) => kind.key).filter((key) => !named.has(key)));
    }, [kinds, linkKinds]);
    // Each link kind bound with its patch door is a record of the one history (#1541, U10), its session named by its slot.
    const linkRecords = useMemo(() => linkKindRecords(linkKinds), [linkKinds]);
    // An event a gesture moves under the key its fields build takes the links naming it with it (east-workspace#1709):
    // asked as the gesture is recorded, of the links this render holds — read below, with the editing's drafts in place.
    const linksFollow = useRef<ScheduleFollowing | undefined>(undefined);
    const following = useCallback<ScheduleFollowing>((moved) => linksFollow.current?.(moved) ?? { changes: [] }, []);
    const eventEditing = usePlanEventEditing({
        kinds, records: linkRecords, storageKey, joined, range: eventRange, recordSlices: eventSlices, held: heldCells, drawsLanded, rekeys, following, autosave,
        words: words.m,
    });
    const history = eventEditing.history;
    historyRef.current = history;
    // What was selected of an event given another key stays selected under it — the inspector open on it still, before
    // the frame is drawn without it: left on the old key, it would open the other session's event.
    const renumbered = eventEditing.renumbered;
    useLayoutEffect(() => {
        if (renumbered.size === 0) return;
        const moved = new Map<string, string>();
        for (const [kind, ids] of renumbered) for (const [from, to] of ids) moved.set(printEventRef({ kind, key: from }), printEventRef({ kind, key: to }));
        const ui = controller.getSnapshot().store.ui;
        if (ui.elements.some((key) => moved.has(key))) controller.selectEvents(ui.elements.map((key) => moved.get(key) ?? key), ui.selected);
    }, [renumbered, controller]);

    // ── The app's optimiser (#1409, #1419, east-workspace#1622) ───────────
    // One run over the plan window in view — asked the window, the unit the axis is zoomed to and the rail's narrowing,
    // the event kinds' unsaved edits sent as drafts — its answer's patches landed on the event kinds' events as one step
    // of the history, and what the runs left on them until Apply: each element's operation, and the ghosts of where
    // events stood. While the call is out the canvas holds its lock: no drag, no drop, no carry, no history action.
    const landingRoot = useRef<HTMLDivElement | null>(null);
    const landing = useLanding(landingRoot);
    const landingStyles = useLandingStyles();
    const format = useFormatters();
    const optimiseTypes = useMemo(() => planOptimiseTypes(kinds), [kinds]);
    // What the runs left on the events (R17), each mark under the key its event stands under now, whoever moved it there —
    // a gesture since, its Undo or its Redo, or the run's own (ruling 16 of east-workspace#1709).
    const { marks: optimised, keep: keepOptimised, clear: clearOptimised } = useOptimiseMarks<PlanOptimised, SchedulePoint>(eventEditing, eventEditing.version, planMarksUnder);
    const planWindow = useMemo((): PlanOptimiseWindow | undefined => {
        if (scale === undefined || scale.window.min.type !== "time" || scale.window.max.type !== "time") return undefined;
        return { from: scale.window.min.value, to: scale.window.max.value };
    }, [scale]);
    // The window's label is the period: what the eye, the footer's line and a refusal name.
    const periodName = planWindow === undefined ? "" : format.range(planWindow.from, new Date(planWindow.to.getTime() - 1));
    const landingsByKey = useMemo(() => new Map(landings.map((landing) => [landing.key, landing] as const)), [landings]);
    // A resource's key as its landing row draws it (east-workspace#2079): what it is said by where the canvas knows no name
    // for it. One beneath another of `data`'s rows is no entry of theirs, and its key names no type to draw it by.
    const resourceKey = useCallback<PlanCanvasInspect["resourceKey"]>((ref) => (landingsByKey.get(ref.kind)?.top === true ? rowKeyText(ref.key) : ref.key),
        [landingsByKey, rowKeyText]);
    const latestOptimise = useRef({ optimised, eventEditing, kinds, landings, format, optimiseTypes, periodName, slices, scale, index: indexRef, resourceKey });
    latestOptimise.current = { optimised, eventEditing, kinds, landings, format, optimiseTypes, periodName, slices, scale, index: indexRef, resourceKey };
    const landAfter = useRef<(run: number) => void>(() => undefined);
    // Each kind's session, by the record it edits: what the run takes its drafts from, and waits on before its answer lands.
    const optimiseSessions = useMemo(() => {
        const records = new Map(kinds.map((kind) => [kind.key, kind.editing.sourceId] as const));
        return scheduleOptimiseSessions(() => latestOptimise.current.eventEditing, (kind) => records.get(kind), words);
    }, [kinds, words]);
    const run = useOptimise<PlanOptimiseRequest, PlanOptimiseResult>({
        name: optimise?.name ?? null, binding: optimise ?? PLAIN_FUNC_BINDING,
        sessions: optimiseSessions, settleKey: eventEditing.version,
        // The events an answer touches that the page does not hold, read by their keys before it lands (rule 8).
        rowsByKey: eventEditing.rowsByKey,
        requestType: optimiseTypes.request, resultType: optimiseTypes.result,
        scope: planWindow === undefined ? "" : `${planWindow.from.getTime()}:${planWindow.to.getTime()}`, storageKey,
        onLanded: (result, request, n, read) => {
            const now = latestOptimise.current;
            const runText = words.number(n);
            const landed = landPlanOptimise({
                kinds: now.kinds, types: now.optimiseTypes, editing: now.eventEditing,
                held: (kind, id) => now.eventEditing.row(kind, id) ?? read(kind, id), request, result,
                label: optimiseMessages.step({ run: runText }), period: now.periodName, runText,
                rows: now.index.current?.rows ?? [], format: now.format, before: now.optimised, resourceKey: now.resourceKey,
            });
            // Events the page does not hold are read by their keys, and the answer lands once they are (rule 8).
            return optimiseLandedCounts(landed, (left) => { keepOptimised(left); landAfter.current(n); });
        },
    });
    // The lock (R2): while a call is out, nothing is dragged, dropped, carried or undone.
    const locked = run.running;

    // ── The event kinds' events (#1192, #1541) ────────────────────────────
    // Read over the range the scale draws, what the viewer hides left out
    // (#1195), every kind's drafts in place (#1194), and joined into the rows
    // they land on, wherever the canvas makes them. Read by a component of
    // their own (`PlanEventsReader`, in `provide`), which hands them over only
    // when they move.
    // The paged rows in view, as the body reports them at rest (#1039): what the reader of the kinds' cells reads.
    const [cellSpans] = useState(createCellSpanStore);
    // The group rows in view, as the body reports them at rest beside them (#1716): what the reader of their counts of the
    // events beneath them reads — and the store each of those rows reads its own counts from.
    const [bandSpans] = useState(createBandSpanStore);
    const [bandCounts] = useState(createBandCountsStore);
    // Hovered/focused legend stage for `Plan.barCells` (#1983): external store so only mounted bar rows re-render.
    const [barStage] = useState(createBarStageStore);
    // Each read of the events that lands, with what it was read over (#1771): what the frame's footer counts the window's
    // events from — handed over by the reader, which the canvas renders nothing for.
    const [placings] = useState(createEventPlacings);
    // A paged source's rows beside their nested series index (#1438): their collections read a cell at a time by a
    // component of its own (`PlanNestedReader`, in `provide`), each window drawn through the root's seam with what it read.
    const [nestedViews] = useState(createNestedViewStore);
    const [nestedLead, setNestedLead] = useState<PlanNestedLead | undefined>(undefined);
    // The rows waiting on the nested series' read in flight (#1438): they wash as a paged kind's unread rows do.
    const [nestedWaiting, setNestedWaiting] = useState<ReadonlySet<RowKey>>(NO_ROWS_WAITING);
    // A read of the nested series that failed (#1438): said on the footer's line, with Retry, as a window's is.
    const [nestedFailure, setNestedFailure] = useState<PlanNestedFailure | undefined>(undefined);
    // The span of what every series reads (#1438), shown or not (#1440): the horizon a canvas holding its own window spans,
    // and what a zoom keeps that window inside — even with every series switched off.
    const [nestedSpan, setNestedSpan] = useState<PlanNestedSpanRead | typeof SPAN_READING | undefined>(undefined);
    // The hold takes the span as it is told, held while it is read again: before the render that follows, which reads the
    // time the canvas knows from it.
    const takeNestedSpan = useCallback((read: PlanNestedSpanRead | typeof SPAN_READING | undefined) => {
        if (read !== "reading") windowHold.span = read?.span;
        setNestedSpan(read);
    }, [windowHold]);
    // The time the canvas knows anything of (#1740): where its date navigator's arrows stop, as its presets and its pans
    // do — as the hold keeps it, so each bounds by the same time while its sources' dates are read again. Made again as
    // the series' span lands, which the hold has taken by then, so what follows it reads it again.
    const knownSpan = nestedSpan === "reading" ? windowHold.span : nestedSpan?.span;
    const knownTime = useCallback(() => heldKnownTime(windowParts, hostData.axis, windowHold),
        // eslint-disable-next-line react-hooks/exhaustive-deps -- the hold is mutable: the span says its own moved
        [windowParts, hostData.axis, windowHold, knownSpan]);
    // A link end the cells do not hold (#1438): a run the links focus names on a row read lean, outside the cells read,
    // has its row read whole by its key — every such row in one request — and drawn whole in its lean row's place, the run
    // where its times put it. The rows asked stay whole while the focus lasts (`linkEnds`, set below once the rows draw).
    const [linkEnds, setLinkEnds] = useState<{ readonly focus: string; readonly ids: readonly string[] }>(NO_LINK_ENDS);
    const linkRowsRead = useCallback((): ReadonlyMap<string, Uint8Array> => {
        if (whole === undefined || linkEnds.ids.length === 0) return NO_LINK_ROWS;
        const read = whole.readAll(linkEnds.ids);
        if (read.type !== "some") return NO_LINK_ROWS;
        const out = new Map<string, Uint8Array>();
        for (const [id, row] of read.value) if (row.type === "some") out.set(id, row.value);
        return out;
    }, [whole, linkEnds]);
    const { result: linkRowsResult } = useTrackedEvaluation(linkRowsRead);
    const linkRows = linkRowsResult.ok ? linkRowsResult.value : NO_LINK_ROWS;
    // Over lean rows whose series make their rows a level at a time (#1847), each window made under the folds the
    // controller holds, read as it is asked.
    const nested = usePlanNestedRoot(editing.value, editing.data, editing.data.nested.type === "some" ? nestedLead : undefined, editing.drafted,
        linkRows, controller.folds);
    // Each window of those rows kept while what it is made from holds (#1712, #1713): the event kinds' wrapper reads every
    // window again as their events move, and the cells' reader each it wants as it reads — both through it, so neither
    // makes a window's rows again that would be the same.
    const kept = usePlanKeptRoot(nested.value, nested.data, events !== undefined);
    // ── The link kinds' links (#1541, U10) ────────────────────────────────
    // Each kind's links, rows of the app's record read whole, with its session's drafts in place — a stored link as
    // drafted, one its draft adds, as the Connect tool draws one — join the root's own: each end names its event as a
    // link built in code does, so the links focus, the ribbons and the far ends read by key take them as they are.
    const readLinks = useCallback(() => readLinkKinds(linkKinds), [linkKinds]);
    const { result: linksResult } = useTrackedEvaluation(readLinks);
    const linksRead = linksResult.ok ? linksResult.value : NO_LINK_KINDS_READ;
    const linkDrafted = useDraftedRows(eventEditing, linkKinds);
    const [linkStanding] = useState(() => new DraftedStanding());
    const ofKinds = useMemo(() => kindLinks(linkKinds, linksRead, linkDrafted, linkStanding), [linkKinds, linksRead, linkDrafted, linkStanding]);
    linksFollow.current = useMemo(() => linkFollowing(linkKinds, linksRead, linkDrafted), [linkKinds, linksRead, linkDrafted]);
    // The kinds holding more links than are drawn: none of their links draws, and Connect draws none of them.
    const linksOverCap = useMemo(() => linksOver(linkKinds, linksRead), [linkKinds, linksRead]);
    const linked = useMemo(() => (ofKinds.length === 0 ? kept : {
        value: { ...kept.value, links: [...kept.value.links, ...ofKinds] },
        data: { ...kept.data, links: [...kept.data.links, ...ofKinds] },
    }), [kept, ofKinds]);
    // Which of `data`'s series its pick shows (#590), as the Series tab switches them: the root's page function reads
    // which are on as it makes a window, so the wrappers a paging driver reads the rows through name a switch in their
    // revision — the nested series', and the event kinds'.
    const pickVersion = useSliceReactivity(linked.data.pick.type === "some" ? linked.data.pick.value.key : undefined);
    // The event kinds' events joined into the drafted root's own rows, and its links' event ends named where the events
    // draw (#1192, #1541). In `Plan.series.tree` mode, `PlanTreeEngine` joins events per lane window directly.
    const isTreeRoot = treeSeamOf(linked.data) !== undefined;
    const shown = usePlanEventRoot(linked.value, linked.data, !isTreeRoot && events !== undefined ? lead : undefined, events, hidden, pickVersion);
    const value = shown.value;
    const data = shown.data;
    const treeSeam = treeSeamOf(data);
    // Parent-keyed flat-node deep tree (`Plan.series.tree`): owns per-parent lazy lanes, bounded viewport concurrency,
    // pinned ancestors, Slice hierarchy/facet narrowing, and 1-RTT `jumpToPath`.
    // Return a constant sentinel when `treeSeam === undefined` so non-tree Plans never take an extra commit on `setValue` (#815).
    const selectTreeFolds = useCallback((s: PlanSnapshot) => (treeSeam === undefined ? NO_TREE_FOLDS : {
        collapsed: s.store.ui.collapsed,
        standing: s.store.standing,
        overrides: s.store.overrides,
    }), [treeSeam]);
    const treeFolds = useControllerSelector(controller, selectTreeFolds, sameTreeFolds);
    const tree = usePlanTree({
        seam: treeSeam,
        rowsPart,
        collapsed: treeFolds.collapsed,
        standing: treeFolds.standing,
        overrides: treeFolds.overrides,
        nestedLead: treeSeam !== undefined ? nestedLead : undefined,
        drafted: editing.drafted.drafts,
        draftsVersion: editing.draftsVersion,
        events,
        eventLead: events !== undefined ? lead : undefined,
        hidden: hidden ?? NONE_HIDDEN,
        landings,
        defaultRowPx: planGeometry(denseOf(data)).row,
        pickVersion,
    });
    // What the viewer hides of the Plan's own rows, which the canvas draws none of (#1195): the levels its toolbar
    // steps through are those of the rows it draws (#1853).
    useLayoutEffect(() => { controller.setRowsHidden(rowsHidden); }, [controller, rowsHidden]);
    // Props sync. A new DATA identity reconciles the UI state (#610); the
    // render below already drew the reconciled view, so this commits what is
    // on screen and renders nothing more.
    useLayoutEffect(() => { controller.setValue(value, data); }, [controller, value, data]);
    useLayoutEffect(() => {
        if (tree !== undefined) controller.setTreeModel(tree.rows, tree.hasChildren, tree.maxDepth);
    }, [controller, tree]);
    // A paged canvas's drafts moved under the same source: its windows are
    // read again, the rows it has standing in until they land (#821).
    const draftsVersion = editing.draftsVersion;
    useLayoutEffect(() => { if (draftsVersion > 0) controller.refreshSource(); }, [controller, draftsVersion]);
    // So did its event kinds' events, which every window is placed with (#1541).
    const leadVersion = lead.version;
    useLayoutEffect(() => { if (leadVersion > 0) controller.refreshSource(); }, [controller, leadVersion]);
    // So did what was read of the rows' nested series index (#1438), which every window is drawn with.
    const nestedVersion = nestedLead?.version ?? 0;
    useLayoutEffect(() => { if (nestedVersion > 0) controller.refreshSource(); }, [controller, nestedVersion]);
    // So did which of `data`'s series its pick shows (#590): a window draws with them, and names them in its revision.
    useLayoutEffect(() => { if (pickVersion > 0) controller.refreshSource(); }, [controller, pickVersion]);
    // The source's channels are listened to while the canvas is mounted.
    useEffect(() => controller.connect(), [controller]);

    // ── The rows: inline, `Plan.series.tree` resident rows, or the paged source's resident ones (§3.8) ──
    // Either windowed arm — `paged`, `pinned`, `live`, or a flat-node `Plan.series.tree`.
    const paged = tree !== undefined || data.rows.type !== "inline";
    // The inline arm is the canvas's BLOCKS (#823), one after another — the
    // stream's order is the render order (#822) — keyed for the canvas once
    // per decoded array. The Plan's own `rows` the viewer hides in the Series
    // tab are left out, each with the rows under it (#1195): they ride fixed
    // blocks, whole in every window, so inline or paged they leave alike — once per rows array, the array the
    // controller counts the levels of (#1853).
    const all = tree !== undefined ? tree.rows : data.rows.type === "inline" ? canvasRowsOf(data.rows.value) : paging.rows;
    const rows = drawnRowsOf(all, rowsHidden);
    const index = useMemo(() => indexRows(rows), [rows]);
    indexRef.current = index;
    const barLegend = useMemo(() => collectBarLegend(index.rows), [index.rows]);

    // ── The UI state the body lays out from ───────────────────────────────
    // Reconciled against the rows rendered NOW: a new value's first render
    // already has its vanished rows' focus / collapse gone and its fresh
    // declared collapse applied — no flash frame — and `setValue` commits the
    // same transition (#815). A paged source's resident rows are not all its
    // rows, so its key set says nothing is gone (#813). A row with rows under it
    // takes what Collapse all or Expand all left standing as it is drawn, as
    // the commit gives it (#1777) — under a number of open levels, by its depth
    // among the rows the commit reconciles against, the same depths it takes
    // (worked out once per rows array). Selection is not in the view: each row
    // reads its own, so a click renders two rows and never this.
    const reconcileModel = useMemo<PlanReconcileModel>(() => {
        const baseDepths = planLevelDepths(all);
        if (tree === undefined || tree.hasChildren.size === 0) {
            return {
                alive: new Set(index.byKey.keys()),
                complete: !paged,
                declaredCollapsed: index.initiallyCollapsed,
                declaredGrain: declaredGrainOf(data),
                parents: [...index.children.keys()],
                depths: baseDepths,
            };
        }
        const depths = new Map(baseDepths);
        for (const key of tree.hasChildren) {
            if (!depths.has(key)) {
                const d = index.depth.get(key);
                if (d !== undefined) depths.set(key, d);
            }
        }
        return {
            alive: new Set(index.byKey.keys()),
            complete: !paged,
            declaredCollapsed: index.initiallyCollapsed,
            declaredGrain: declaredGrainOf(data),
            parents: [...new Set([...index.children.keys(), ...tree.hasChildren])],
            depths,
        };
    }, [index, paged, data, all, tree]);
    const selectView = useCallback((s: PlanSnapshot) => uiViewOf(s, reconcileModel), [reconcileModel]);
    const view = useControllerSelector(controller, selectView, sameUiView);
    const seek = useControllerSelector(controller, selectSeek);
    const anchor = useControllerSelector(controller, selectAnchor);
    const scroll = useControllerSelector(controller, selectScroll);

    // ── The model ─────────────────────────────────────────────────────────
    const dense = denseOf(data);
    // The axis KIND (#631) — every window read speaks its slice arm, and a
    // row whose instants ride another arm is a diagnostic row (#811).
    const axisKind = data.axis.type;
    // An ordinal axis orders its instants by the declared list.
    const ordinalIndex = useMemo(() => ordinalIndexOf(data.axis), [data.axis]);
    // The scale's period is what the derivations fold to.
    const period = scale?.period;
    // Renderer-side derivations (§4.2 — the Table idiom): the IR declares
    // rollups / aggregates / summaries / folds; the numbers are computed here,
    // each row's entries kept by identity while they hold (#815). Every row's
    // values fold to the scale's period first (#824) — a resolution change
    // re-derives, a pan does not. A row whose instants ride another arm
    // renders in place as a DIAGNOSTIC row and derives nothing (#811). A
    // derived number prints in the locale (#820).
    // Over paged rows beside their nested series index, a parent's subtotals are e3's, as the reader read them (#1438).
    const parentSubtotals = nestedLead?.parents;
    const treeChildCounts = tree?.childCounts;
    const fresh = useMemo(
        () => derivePlan(index, ordinalIndex, axisKind, words, period, parentSubtotals, treeChildCounts),
        [index, ordinalIndex, axisKind, words, period, parentSubtotals, treeChildCounts]);
    const derived = useStableDerived(fresh);
    // The R1 link graph — rows an edge touches grow the `links` control.
    // With every link always drawn, none does: there is nothing for it to gather.
    const linksAlways = linksDraw === "always";
    const linkedKeys = useMemo(() => (linksAlways ? NO_LINKED_KEYS : linkedRowKeys(data.links)), [linksAlways, data.links]);
    // The element a link's end names, by (row, element) — where its ribbon
    // meets the row, as the element draws (#1258), and the ribbons'
    // off-window resolution: a run, or an event's element however it draws
    // (#1192).
    const linkedElementOf = useCallback((rowKey: string, runKey: string): LinkedElement | undefined => {
        const row = index.byKey.get(rowKey);
        return row !== undefined && scale !== undefined ? linkedElement(row, runKey, scale) : undefined;
    }, [index, scale]);

    // ── Chrome: transport, search ─────────────────────────────────────────
    // The series library (#590) is the library pane's Series tab (#1195): the
    // Plan feeds ITSELF the picked series, and the frame has no Series button.
    // What the chrome tells the truth with (#567 D9). `partial` says some
    // block does not hold every element: counts across the canvas cover the
    // loaded windows, and so does a top-level section's member count and
    // strip. Every other parent derives from one entry's subtree, which a
    // window holds whole, so its numbers are exact (`spansWindows`, #822).
    // The footer's loading line (#1398, CL3) says, in ELEMENTS, which of the
    // source's are read — the span nearest the viewport — that a new
    // narrowing's rows are, or which read failed; never how many have landed.
    const failures = paging.failures;
    const pagingError = tree !== undefined ? tree.error : paging.sourceError;
    // Its Retry asks every failed window and the source's own failed reads again, at once — never after the
    // runtime's retry gap, which a read alone waits out.
    const retryFailed = useCallback(() => {
        if (tree !== undefined) tree.retry();
        else controller.retry();
    }, [tree, controller]);
    // Whether the view waits for a read (#1398): a window it shows in flight — never one read ahead of it, which nothing on
    // screen waits for — or the window under it not asked yet, from the moment the view shows its rows not read, so the
    // reveal clock runs from the view's arrival. The driver settles it with the rest, from the windows the frame's range
    // shows, so a landing says it in the commit that draws it; the narrow layout, which reports no range, any in flight.
    const waits = tree !== undefined ? tree.loading : (paged && paging.viewLoading);
    // The event kinds read by their cells over paged rows (#1039): while their cells are read, the rows the canvas holds
    // whose cells have not landed wait for them, as a window's rows do (#1398, CL2) — the line says so, in their events'
    // noun, and main is busy.
    const cellsRead = lead.cells;
    const cellsReading = cellsRead?.drawn !== undefined && cellsRead.reading;
    const cellsNoun = useMemo(() => {
        const slot = seriesKinds(eventParts)[0];
        const kind = slot === undefined ? undefined : kinds.find((k) => stringEqual(k.key, slot));
        return kind === undefined ? undefined : words.m.saveNoticeNoun({ kind: kind.name.toLocaleLowerCase(words.locale), n: 2 });
    }, [eventParts, kinds, words]);
    // A resource whose cells have not landed, or are read again (#1398, CL2): its landing row and the rows beside it for
    // its kinds' further ways of drawing are unread, and draw the region wash under what they hold — never an empty row.
    const drawnResources = cellsRead?.drawn;
    const pagedEvents = events?.paged === true;
    const cellsUnread = useMemo(() => (drawnResources === undefined || !pagedEvents ? undefined : (row: PlanRowValue): boolean => {
        const target = landingTargetOf(row.id, landings, kinds);
        // A row beneath a resource waits on the resource's cells, which its events are read by (#1541, U1).
        const read = target?.kind === "resource" ? readResourceOf(target.landing, target.path) : undefined;
        return read !== undefined && !drawnResources.has(scheduleCellId(read.slot, read.key));
    }), [drawnResources, pagedEvents, landings, kinds]);
    // A row whose nested series' cells are read (#1438) — a pan, a zoom or a scroll to tiles not held, or a commit —
    // is unread the same way until they land: washed under what it holds, never an empty plot. For `Plan.series.tree`,
    // newly expanded rows whose series reads nested tiles also wash on their very first frame before `PlanNestedReader`
    // hears the updated view, eliminating the blank-white frame between lane landing and tile landing.
    const nestedSeriesKeys = useMemo(() => {
        const seam = nestedSeamOf(data);
        return seam === undefined ? undefined : new Set(seam.uses.map((u) => u.series));
    }, [data]);
    const nestedCovered = nestedLead?.covered;
    const isExpandedTreeGroup = useCallback((rowKey: string): boolean => !view.collapsed.has(rowKey), [view.collapsed]);
    const unread = useMemo(() => {
        const hasTreeNested = treeSeam !== undefined && nestedSeriesKeys !== undefined && nestedFailure === undefined;
        if (nestedWaiting.size === 0 && !hasTreeNested) return cellsUnread;
        // Restrict pre-waiting `covered` wash to rows inside the reported visible stretch (`nestedViews`),
        // so off-screen VirtualRows overscan rows behind the scroll direction never stay stuck `unread` / `aria-busy`.
        let inNestedView: Set<RowKey> | undefined;
        if (hasTreeNested) {
            const nv = nestedViews.get();
            if (nv !== undefined) {
                inNestedView = new Set<RowKey>(nv.apart);
                const w = nv.walked;
                if (w !== undefined) {
                    const firstIdx = index.rows.findIndex((r) => stringEqual(r.key, w.first));
                    if (firstIdx >= 0) {
                        const lastIdx = index.rows.findIndex((r) => stringEqual(r.key, w.last));
                        const endIdx = lastIdx >= firstIdx
                            ? lastIdx
                            : Math.min(index.rows.length - 1, firstIdx + Math.max(0, w.count - 1));
                        for (let i = firstIdx; i <= endIdx; i++) inNestedView.add(index.rows[i]!.key);
                    }
                }
            }
        }
        return (row: PlanRowValue): boolean => {
            if (nestedWaiting.has(row.key)) return true;
            if (hasTreeNested && row.id.type === "entry" && nestedSeriesKeys.has(row.id.value.series)
                && !(row.kind.type === "group" && isExpandedTreeGroup(row.key))
                && (inNestedView === undefined || inNestedView.has(row.key))
                && nestedCovered?.has(row.key) !== true) return true;
            return cellsUnread?.(row) === true;
        };
    }, [cellsUnread, nestedWaiting, treeSeam, nestedSeriesKeys, nestedFailure, nestedCovered, isExpandedTreeGroup, nestedViews, index.rows]);
    // The canvas body: the ribbons' positioning parent, the keyboard surface,
    // and what the narrow layout measures (§10, #570 — below the adaptive
    // contract's compact width the Plan is a review tool, cards and tabs; the
    // signal is the CONTAINER the body renders in, never the viewport).
    const focusBodyRef = useRef<HTMLDivElement | null>(null);
    const narrow = useContainerBelow(focusBodyRef, PLAN_NARROW_BELOW);
    // The layout the controller reads, set as the render that lays it out commits — before the windows are read again for
    // it below — so a render React throws away moves nothing. Its first render reads `true`, as the hook's first answer is.
    useLayoutEffect(() => { wideNow.current = !narrow; }, [narrow]);
    // A change of layout over lean rows made a level at a time (#1847): its windows read again, made whole under the other
    // — every row for the narrow layout's cards, those under the folds for the wide one. Nothing for any other Plan.
    const lazySeam = nestedSeamOf(data)?.lazy.type === "some";
    useLayoutEffect(() => { if (lazySeam) controller.refreshSource(); }, [controller, narrow, lazySeam]);
    // The rows the narrow layout's cards draw, in order (#1438): kept while they are the same rows, so a list drawn again
    // over them asks for nothing again.
    const [narrowShown, setNarrowShown] = useState<readonly PlanRowValue[]>(NO_ROWS_IN_VIEW);
    const onNarrowShown = useCallback((rows: readonly PlanRowValue[]) => setNarrowShown((was) =>
        (was.length === rows.length && was.every((row, i) => row === rows[i]) ? was : rows)), []);
    // What the view shows at rest that is not read yet, as its last report at rest said it (#1398, CL3): a run whose
    // windows are on their way, or rows whose cells have not landed — what it still waits for once a window has landed and
    // before the cells its rows are drawn from are asked, which they are only once the view has said which rows it shows.
    // The line and the busy follow it, so a window and its rows' cells read one after the other are one wait on the
    // builder's reveal clock, never two each too short to say. A Plan with no cells to read waits on its windows alone,
    // as its driver says them.
    const [viewAwaits, setViewAwaits] = useState(NOTHING_AWAITED);
    // What it is now, so a report that moves nothing sets nothing: a state set again as it was can still draw once more.
    const awaited = useRef(NOTHING_AWAITED);
    const awaitInView = useCallback((run: boolean, cells: boolean) => {
        const was = awaited.current;
        if (was.run === run && was.cells === cells) return;
        awaited.current = { run, cells };
        setViewAwaits(awaited.current);
    }, []);
    const rowsInView = useRef<readonly PlanRowValue[]>(NO_ROWS_IN_VIEW);
    useEffect(() => {
        // Cells landing draw the rows in view: what they were waited for.
        awaitInView(awaited.current.run, unread !== undefined && rowsInView.current.some(unread));
    }, [unread, awaitInView]);
    // Clear desktop view waits when narrowing (the narrow list reports its shown cards via `narrowShown`), and clear
    // `narrowShown` when widening so returning to narrow starts clean without stale cards.
    useEffect(() => {
        if (narrow) {
            rowsInView.current = NO_ROWS_IN_VIEW;
            awaitInView(false, false);
        } else {
            setNarrowShown(NO_ROWS_IN_VIEW);
        }
    }, [narrow, awaitInView]);
    // A read of the cells that failed is no read in flight (#1710): the rows it left unread wait on nothing — the line says
    // the failure, with Retry — so neither the line nor main is busy for them.
    const cellsFailed = cellsRead?.error !== undefined;
    // The narrow list's own (#1438, #1813): a card it shows whose event cells or nested series' cells have not landed yet
    // is what it waits on, as a row in view is on the desktop — so the line says so and each card's loading bar reveals on
    // the reveal clock, never a card with nothing drawn and nothing said.
    const narrowCellsAwaits = narrow && !cellsFailed && cellsUnread !== undefined && narrowShown.some(cellsUnread);
    const narrowAwaits = narrowCellsAwaits || (narrow && nestedWaiting.size > 0 && narrowShown.some((row) => nestedWaiting.has(row.key)));
    const awaits = narrow ? narrowAwaits : viewAwaits.run || (viewAwaits.cells && !cellsFailed);
    // Whether each entry of the rows is a group (#1710) — a hall, its presses beneath it: the `rows` source counts its
    // entries, so its count is of groups there. The rows of a fixed block are the Plan's own, never the source's. The
    // last answer stands while no entry is read — a new narrowing's rows on their way — so the count's noun holds under
    // the reader.
    const pagedBlocks = paging.blocks;
    const groupEntries = useMemo(
        () => entriesAreGroups(index, paged ? (row) => pagedBlocks[row.block]?.fixed === true : undefined),
        [index, paged, pagedBlocks]);
    const groupEntriesKnown = useRef(groupEntries);
    if (groupEntries !== undefined) groupEntriesKnown.current = groupEntries;
    const countsGroups = groupEntriesKnown.current === true;
    // What the rail counts each source in (#1344): the rows in the Plan's word for them — its word for a group where each
    // entry is one — an event kind's events, `print job events`.
    const rowsWord = countsGroups ? words.m.groupsNoun({ n: 2 }) : words.m.saveNoticeNoun({ kind: undefined, n: 2 });
    const nouns = useMemo(() => planNouns(kinds, tabs, rowsWord, words.locale), [kinds, tabs, rowsWord, words.locale]);
    // A failed read of the event kinds' rows (#1398, CL3) is said on the same line, after the rows' own failures, paged
    // or not: in the noun the rail counts each kind in whose own events it could not read — else, none of theirs failing,
    // the rows' — with Retry, which asks those kinds' records again at once (`retryPeriod`: a record read a window at a
    // time refreshed, which rearms what failed, else the kind's source of the slice asked again) — every kind's, where
    // none of theirs failed — and reads the events again, since what failed may be another record their colours read
    // (#2172). Said there alone, never in the toolbar's chip too: a read's failure is said once.
    const eventsFailure = lead.error;
    const eventsNoun = useMemo(
        () => (eventsFailure === undefined ? undefined : words.m.eventsFailedNoun({ kinds: eventsFailure.kinds.map((slot) => nouns[slot] ?? slot) })),
        [eventsFailure, nouns, words]);
    const retryEvents = useCallback(() => {
        const failed = eventsFailure?.kinds ?? [];
        const asked = failed.length === 0 ? kinds : kinds.filter((kind) => failed.some((slot) => stringEqual(slot, kind.key)));
        retryPeriod(asked.map((kind) => ({ entries: kind.entries, part: eventParts.find((p) => stringEqual(p.kind.key, kind.key))?.part })));
        eventsFailure?.retry();
    }, [eventsFailure, kinds, eventParts]);
    // A failed read of the rows' nested series (#1438) is said on the same line, after the windows' own failures and
    // before the event kinds': in the rows' noun, with Retry, which asks the failed reads of the rows' record again.
    const nestedFailed = nestedSeamOf(data) !== undefined ? nestedFailure : undefined;
    const nestedNoun = useMemo(() => (nestedFailed === undefined ? undefined : words.m.eventsFailedNoun({ kinds: [] })), [nestedFailed, words]);
    const transport = useMemo<PlanTransport | undefined>(() => {
        // A canvas that reads neither a paged source nor event kinds has nothing to say on the line.
        if (!paged && events === undefined) return undefined;
        const failed = failures[0];
        const rowsFailed = failed !== undefined || pagingError !== undefined;
        const replacing = tree !== undefined ? tree.replacing : paging.replacing;
        const complete = tree !== undefined ? !tree.loading : paging.complete;
        const loading: PagedLoading | undefined = failed !== undefined ? { kind: "failed", from: failed.from, to: failed.to, reason: failed.error }
            : pagingError !== undefined ? { kind: "failed", from: undefined, to: undefined, reason: pagingError }
                : nestedFailed !== undefined ? { kind: "failed", from: undefined, to: undefined, reason: nestedFailed.reason }
                    : eventsFailure !== undefined ? { kind: "failed", from: undefined, to: undefined, reason: eventsFailure.reason }
                        : replacing ? { kind: "filtering" }
                            : waits ? { kind: "loading", from: tree !== undefined ? undefined : paging.reading?.from, to: tree !== undefined ? undefined : paging.reading?.to }
                                : cellsReading || awaits ? { kind: "loading", from: undefined, to: undefined }
                                    : undefined;
        // The nested series' read that failed, in the rows' noun, its Retry its own.
        const cellsOfRowsFailed = !rowsFailed && nestedFailed !== undefined;
        // The event kinds' read that failed, in its own noun, its Retry its own.
        const eventsFailed = !rowsFailed && !cellsOfRowsFailed && eventsFailure !== undefined;
        // The events' noun while their cells are what the view waits for; the rows' while a run is.
        const cellsWaited = cellsReading || (narrow ? narrowCellsAwaits : !viewAwaits.run && viewAwaits.cells);
        const noun = cellsOfRowsFailed ? nestedNoun : eventsFailed ? eventsNoun : loading?.kind === "loading" && !waits && cellsWaited ? cellsNoun : undefined;
        const retry = cellsOfRowsFailed ? nestedFailed.retry : eventsFailed ? retryEvents : retryFailed;
        return { partial: paged && !complete, loading, retry, ...(noun === undefined ? {} : { noun }) };
    }, [paged, events, failures, pagingError, nestedFailed, nestedNoun, eventsFailure, eventsNoun, retryEvents, tree, paging.replacing, waits, paging.reading,
        paging.complete, retryFailed, cellsReading, awaits, narrow, narrowCellsAwaits, viewAwaits, cellsNoun]);
    const partial = transport?.partial;
    // Cold load (#1398, CL5): nothing of a paged source landed yet, and no failure to say — the frame's skeleton
    // covers the Plan. After it, a read the view waits for — a window, its rows' cells — leaves it live and busy.
    const cold = tree !== undefined
        ? tree.rows.length === 0 && tree.rootTotal === undefined && tree.error === undefined
        : paged ? paging.rows.length === 0 && paging.total === undefined && failures.length === 0 && pagingError === undefined : undefined;
    const frameBusy = cold !== true && (waits || cellsReading || awaits);
    // What stands in while a narrowing is read is retained (#1398, CL8): the view the last narrowing of the paged rows
    // drew while the new one's first window is read (#1344, #1354), or the view Home or End left while the window it goes
    // to is read (CL10).
    const retained = tree !== undefined ? tree.replacing : (paging.replacing || paging.standing);
    // The eye and its parts (#1409, east-workspace#1622): the window's label is the period. The eye is listed only where
    // the window can be optimised (ruled 25 Oct 2026) — event kinds on a time axis. It waits on nothing the canvas reads
    // (rule 6): the request carries no row, so a kind read a cell at a time, and one past the cap of events over the
    // window, run as any other — the function reads the events itself, and its answer lands on what the page holds then.
    const optimiseParts = useOptimiseParts<PlanOptimiseRequest>({
        run, landing, period: periodName,
        readOnly: kinds.length === 0 || planWindow === undefined,
        request: (n) => planOptimiseRequest(planWindow!, latestOptimise.current.scale?.resolution ?? "day", optimiseSlice(latestOptimise.current.slices), n),
        landKey: lead,
    });
    landAfter.current = optimiseParts.landAfter;
    const { acted } = optimiseParts;
    // What the runs left on the events goes with the drafts (R17): once nothing is pending — Save, Discard — nothing
    // is marked. An Undo leaves nothing pending too, but its Redo brings the run's step back (R9): what the runs left
    // is kept while that step is the next to redo.
    const historyVersion = eventEditing.version;
    useEffect(() => {
        if (history.pending === 0 && history.redoOrigin !== "optimise") clearOptimised();
    }, [history, historyVersion, clearOptimised]);
    const optimisedMarks = useMemo((): PlanOptimisedMarks => (optimised === undefined ? NO_OPTIMISED_MARKS
        : { ops: optimised.ops, ghosts: optimised.ghosts, lit: landing.lit }), [optimised, landing.lit]);
    // Key search is a capability of the SOURCE (`search` becomes seek — #567
    // D9): a jump rebases residency on the matched ELEMENT, and the canvas
    // positions on the first row that element placed, since a row's id starts
    // with its element's key (#822). The control is keyed on the source
    // itself — another collection, which its query was never asked of — and
    // asks the query it holds again as the search's `again` moves: a new
    // snapshot of the source's data, whose rows the matches it holds no longer
    // index (#821, #1199). New rows over the same data — a pan reading the
    // event kinds' rows again, a draft — move neither, so the search stands.
    // The source of the rows the canvas pages — its `rows` source — keeps its own Search Records, navigation over its
    // whole record (#1513, `find.ts`): the rail narrows, never the key search, and a pick clears what hides its row.
    // Its author leaving Search Records out (#1885) leaves the toolbar no key search at all, over the `rows` source or
    // over rows paged straight from `data`: nothing is handed to the chrome as `search`. The seeks the canvas makes
    // itself — Go to issue, a row revealed, a card's row read by its key — are the controller's, and stay.
    const seekable = searchRecords && rowsPart === undefined && data.rows.type !== "inline" && data.rows.value.seek.type === "some";
    const sourceId = data.rows.type !== "inline" ? data.rows.value.id : "";
    // A pick in it hands the keyboard to the canvas (#1398): the row it brings in takes the focus — the grid's one stop,
    // its ring — once the box has let the keyboard go (below); a step leaves it in the box.
    const [findError, setFindError] = useState<string | undefined>(undefined);
    const hiddenPick = useHiddenPick({ onError: setFindError, uncleared: words.m.keySearchUncleared() });
    const handOff = hiddenPick.handOff;
    const picking = useMemo(() => handOff.search(controller.search), [handOff, controller]);
    // Its box reads a key typed into it at the rows' key type (east-workspace#1696).
    const seekSearch = useMemo<PlanSearch | undefined>(
        () => (seekable ? { ...picking, keyType: planRowKeys(hostData.rowsKeyType).keyType, resetKey: sourceId, requery: seek.again } : undefined),
        [seekable, picking, hostData.rowsKeyType, sourceId, seek.again]);
    // Left out (#1885), the `rows` and event sources are sought for nothing, and none of their rows asked what hides them.
    const findsRows = useMemo(
        () => (searchRecords && data.rows.type !== "inline" ? planPart(slices, ROWS_SOURCE) : undefined),
        [searchRecords, data.rows.type, slices]);
    // Search events alongside rows whenever Search Records is active over the Plan's slice `rows` source (`findsRows !== undefined`):
    // inline-rows Plans keep their existing toolbar without adding Search Records, and `data`-paged Plans without a slice
    // `rows` source keep `controller.search`'s direct `seekSearch` (#1199, #1885, #1904).
    const findsEvents = findsRows !== undefined;
    // The keys the `rows` source holds its rows by, where it gives the canvas its rows (east-workspace#1696): what Search
    // Records reads a key typed into it at and orders the keys it finds by, and what its hidden pick reads a row's id at.
    const rowsKeys = useMemo(() => (findsRows === undefined ? undefined : planRowKeys(hostData.rowsKeyType)), [findsRows, hostData.rowsKeyType]);
    const rowsHiding = useSourceHidden("Plan", findsRows, undefined, rowsKeys?.keyType);
    const rowsFind = usePlanRowsFind({
        part: findsRows, keys: rowsKeys, pick: rowsHiding,
        kinds: findsEvents ? kinds : NO_KINDS,
        eventParts: findsEvents ? eventParts : undefined,
        eventPicks: findsEvents ? eventPicks : undefined,
        landings, editing: eventEditing, heldCells, scale, moveWindow, indexRef,
        clear: hiddenPick.clear, controller, words, onError: setFindError,
        treeSeam, treeJump: tree?.jumpToPath,
    });
    const search = useMemo(
        () => (rowsFind !== undefined ? hiddenPick.search(rowsFind) : seekSearch),
        [rowsFind, hiddenPick, seekSearch]);

    // ── Row focus and the visible rows ────────────────────────────────────
    const { focusVisibleKeys, focusCtx } = usePlanFocus(view.focus, data.links);
    // The links focus's ends whose runs a row read lean does not hold, once its rows draw (#1438): their rows are read
    // whole (above), and stay so while the focus lasts. A row the canvas has not placed has no end to draw.
    const linksFocusKey = view.focus?.kind === "links" ? view.focus.key : undefined;
    const readsWhole = whole !== undefined;
    // Set only when they move: an update that leaves them as they are is still a render, and a window landing — which
    // moves the index — would commit twice (#815).
    useEffect(() => {
        if (linksFocusKey === undefined || !readsWhole || focusVisibleKeys === undefined) {
            if (linkEnds.ids.length > 0) setLinkEnds(NO_LINK_ENDS);
            return;
        }
        const kept = linkEnds.focus === linksFocusKey ? linkEnds.ids : [];
        const ids = new Set(kept);
        for (const link of data.links) {
            for (const end of [link.from, link.to]) {
                const rowKey = rowKeyOf(end.row);
                if (!focusVisibleKeys.has(rowKey) || !index.byKey.has(rowKey) || linkedElementOf(rowKey, end.run) !== undefined) continue;
                const id = entryOf(end.row);
                if (id !== undefined) ids.add(id);
            }
        }
        if (linkEnds.focus !== linksFocusKey || ids.size !== kept.length) setLinkEnds({ focus: linksFocusKey, ids: [...ids] });
    }, [linksFocusKey, readsWhole, focusVisibleKeys, data.links, index, linkedElementOf, linkEnds]);
    // Keyed on the view FIELDS the walk reads (`grain`, `collapsed`), and each
    // row object kept while it holds, so a row's memo survives both a store
    // change that did not move it and a window landing (#616, #815). A links
    // focus gathers its rows wherever they sit (`focusBodyItems`): the walk is
    // the same under it.
    const { grain, collapsed, chartsExpanded } = view;
    const walked = useMemo(() => visibleRows(index, { grain, collapsed }), [index, grain, collapsed]);
    const visible = useStableVisible(walked);
    const pinned = useMemo(
        () => pinnedRows(index).map((row): VisibleRow => ({ row, depth: 0, collapsed: false })),
        [index]);
    // The grain folds top-level entry groups (including direct members of a top-level section) to their strips
    // (`visibleRows`), so the toolbar's GROUP · RESOURCE segment mounts only where it folds one (#632).
    const hasRootGroup = useMemo(() => index.rows.some(isGroupGrainTop), [index]);

    // ── The frame ─────────────────────────────────────────────────────────
    // The virtualizer's scroll viewport and the sticky chrome inside it —
    // what the R2 clamp measures, watched rather than measured once (#812).
    const scrollElRef = useRef<HTMLDivElement | null>(null);
    const headerRef = useRef<HTMLDivElement | null>(null);
    const { canExpand, expandBody, expandGutterBody, heightCtx } = usePlanExpand(
        value, view.focus, focusCtx, { index, visible, derived }, dense, chartsExpanded,
        { scrollElRef, headerRef }, !narrow);
    // Entering a row focus can swap the body tree (R2 unmounts the clicked
    // control), dropping browser focus to <body> and killing the esc rung —
    // re-anchor keyboard focus on the focused ROW (#819: it holds the tab
    // stop from then on), or on the canvas surface in the narrow layout,
    // which has no grid. Focus that stayed in the canvas is left where it
    // is; on the canvas's surface it is a dropped focus kept there until a
    // row takes it (#1398, below), and the focused row takes it here.
    useEffect(() => {
        if (view.focus === null) return;
        const bodyEl = focusBodyRef.current;
        const at = document.activeElement;
        if (bodyEl === null || (at !== null && at !== document.body && at !== bodyEl && bodyEl.contains(at))) return;
        if (narrow) bodyEl.focus();
        else controller.focusItem(rowItemKey(view.focus.key));
    }, [view.focus, narrow, controller]);
    // A search served — its row resolved, the canvas brought to it: a pick's row takes the keyboard (#1398), while the
    // canvas draws it as the keyboard is handed over — never a row the viewer has scrolled away from, whose request the
    // grid would serve by scrolling back. Each search once: a later render never hands it a row an earlier search found.
    const searchSeq = scroll.searchSeq;
    const searchTarget = scroll.targetKey;
    const servedSearch = useRef(searchSeq);
    useEffect(() => {
        if (servedSearch.current === searchSeq) return;
        servedSearch.current = searchSeq;
        if (searchTarget === undefined || narrow) {
            handOff.drop();
            return;
        }
        const key = rowItemKey(searchTarget);
        const served = searchSeq;
        handOff.land(() => {
            // The row the search was served on may draw a frame or two after: the view scrolls to it, and the virtual rows
            // mount it as they follow — a pick whose clear leaves another narrowing standing lands so (review of #1481,
            // finding 3). It takes the keyboard once drawn, while no later search has been served and the focus is still
            // the box's or nowhere; a row never drawn in that time takes nothing.
            let frames = 0;
            const take = (): void => {
                if (servedSearch.current !== served) return;
                const at = document.activeElement;
                if (at !== null && at !== document.body && at.closest(KEY_SEARCH_BOX) === null) return;
                if (drawsItem(focusBodyRef.current, key)) { controller.focusItem(key); return; }
                if (++frames < LAND_FRAMES) requestAnimationFrame(take);
            };
            take();
        });
    }, [searchSeq, searchTarget, narrow, handOff, controller]);
    // The hover cursor: direct DOM writes, zero renders (#609).
    const cursorChipRef = useRef<HTMLDivElement | null>(null);
    const cursor = usePlanCursorController(focusBodyRef, cursorChipRef, scale);
    // The overlay layer (#816): the body listens for every element, and one
    // popover / hover card / tooltip opens where it is asked. Run tooltips read
    // the latest index, scale and words lazily on hover intent (#1818).
    const [anchors] = useState(createOverlayAnchors);
    const hasPopover = data.popover.type === "some";
    const hasHover = data.hover.type === "some";
    const eventDragRef = useRef<ReturnType<typeof usePlanEventDrag>>(undefined);
    const tipContextRef = useRef<PlanRunTooltipContext>({ index, scale, words });
    tipContextRef.current = { index, scale, words, where: (row) => eventDragRef.current?.where(row) };
    const overlayHandlers = usePlanOverlayHandlers(focusBodyRef, controller, anchors,
        useMemo(() => ({ popover: hasPopover, hover: hasHover }), [hasPopover, hasHover]), tipContextRef);

    // ── Recipe + layout ───────────────────────────────────────────────────
    // Density is GEOMETRY, not a recipe variant (#817): one table of every
    // row and slot height, written below as the CSS variables the recipe
    // reads — the same numbers `rowHeight` lays the body out from.
    const recipe = useSlotRecipe({ key: "plan" });
    const styles = useMemo(() => recipe() as unknown as Styles, [recipe]);
    // A coarse pointer's horizon band is taller, its handles' zones wider (#1438).
    const coarse = useCoarsePointer();
    const geometry = planGeometry(dense, coarse);
    const geometryStyle = useMemo(() => planGeometryStyle(geometry), [geometry]);
    const style = useMemo(() => getSomeorUndefined(data.style), [data.style]);
    // The gutter's width (#1680's review): where the viewer last dragged its
    // rule, kept under the canvas's `storageKey`; else the author's
    // `gutterWidth`, a CSS px size string — `pxOf`, not `parseFloat`: a
    // percentage must fall back to the default, never silently become that
    // many pixels (#615); else 240. Held between 168 and 360, widened to take
    // the author's. The rows' template reads it as a CSS variable the drag
    // writes as it runs, so a drag draws no row again; its release keeps it.
    const declaredGutter = (style !== undefined && style.gutterWidth.type === "some" ? pxOf(style.gutterWidth.value) : undefined) ?? GUTTER_W;
    const gutterRange = useMemo(() => gutterBounds(declaredGutter, GUTTER_MIN, GUTTER_MAX), [declaredGutter]);
    const { state: draggedGutter, setState: keepGutter } = usePersistedState<number | null>(`${storageKey}.gutter`, null, keptGutter);
    // The columns a host sets stand after the names, in the gutter's own track: what is dragged, bounded and kept is the
    // names' width, and the gutter is as much wider as they are.
    const columnsPx = planColumnsWidth(columns);
    const gutterW = clampGutter(draggedGutter ?? declaredGutter, gutterRange) + columnsPx;
    const handleRange = useMemo(() => (columnsPx === 0 ? gutterRange : { min: gutterRange.min + columnsPx, max: gutterRange.max + columnsPx }), [gutterRange, columnsPx]);
    // The right axis's rail (#1750), where the Plan declares one: a column after every row's plot, which every band
    // takes — a chart row with a right axis reads its numbers in it, the ruler and every other band leave it blank — so
    // the plot is the rows' width less the gutter and the rail. The narrow layout's cards have none.
    const railPx = data.rightAxis ? geometry.railWidth : 0;
    const gridTemplate = railPx > 0 ? RAIL_TEMPLATE : GUTTER_TEMPLATE;
    // A drag's width, written where the rows read it, with no render.
    const applyGutter = useCallback((width: number) => { focusBodyRef.current?.style.setProperty(PLAN_GUTTER_VAR, `${width}px`); }, []);
    // While the rule moves the links stand where it was: they go until it is let go (the `ribbons` slot).
    const dragGutter = useCallback((on: boolean) => { focusBodyRef.current?.toggleAttribute("data-plan-gutter-dragging", on); }, []);
    const commitGutter = useCallback((width: number) => keepGutter(width - columnsPx), [keepGutter, columnsPx]);
    const height = parseCssSize(style !== undefined ? getSomeorUndefined(style.height) : undefined);
    const maxHeight = parseCssSize(style !== undefined ? getSomeorUndefined(style.maxHeight) : undefined);
    // A declared bound is the whole Plan's: it goes on the WRAPPER around its
    // frame (#1193), and the canvas fills main (`fillParent`) — the Board /
    // Roster / Planner / ValueTree discipline. Passing it inward leaves a
    // percentage (`"fill"` → `"100%"`) resolving against the auto-height
    // wrapper, which computes to `auto`: the frame reports bounded, renders
    // the spacer, and never scrolls. With none, a host that gives the frame a
    // height bounds the canvas the same way (`root/host-bound.ts`); one that
    // gives none lets it grow with its rows, and main with it.
    const hasBody = scale !== undefined;
    const declaredBound = height !== undefined || maxHeight !== undefined;
    const hostBound = useHostBound(focusBodyRef, declaredBound, hasBody);
    const frameFills = declaredBound || hostBound.bounded;

    // ── The drag-target role ──────────────────────────────────────────────
    // A drop is a draft of the editing session (#880): the canvas is a target
    // only while the session can take one. A card lands — from the Plan's own
    // library panel (#1259), or a Library its `sources` lists; the canvas's own
    // runs, chips, tiles and marks move and resize (#825) — where one lands is
    // what its rows proposed at the drop point, from the press it began with
    // (`edit/store.ts`). The drag layer is told whether the gesture was
    // drafted: a drop the row's write refused, or a move back to where it
    // began, is announced as not dropped.
    //
    // Beside event kinds (#1196) the canvas takes their drags too, each one
    // step of the Plan's one history through their recorder: a card on an
    // event kind's row — a template, a backlog event, an author's card on an
    // event — an event's element moved or resized, and an element returned to
    // the Backlog tab (`edit/event-drag.ts`).
    const [editStore] = useState(() => new PlanEditStore());
    // A card's lane is the drag's that rested in it (#1541, U1): let go as the drag ends, so the next begins with none.
    const dragging = useDragLayerOptional()?.active ?? false;
    useEffect(() => { if (!dragging) editStore.cardLane = null; }, [dragging, editStore]);
    const { drop: draftDrop, move: draftMove } = editing;
    const keys = useMemo(() => planKeys(getSomeorUndefined(hostData.id)), [hostData.id]);
    // The Plan's one check of a drop (#1541, U7), over what it would do — an event kind's or one on `data`'s rows: the
    // root's `canDrop`, its answers kept while it is the same function.
    // A row loads write takes no drop (east-workspace#2063): the lock of its entry is asked first, in the canvas's words.
    const entryLock = editing.lock;
    // Where a load wrote a row's entry from (east-workspace#2079), on a Plan read only too.
    const entryOrigin = editing.origin;
    const rowLockText = useMemo(() => (entryLock === undefined ? undefined : (id: PlanRowId): string | undefined => {
        const reason = entryLock.of(id);
        return reason === undefined ? undefined : lockText(reason, words.m);
    }), [entryLock, words]);
    const veto = useMemo(() => createPlanVeto(getSomeorUndefined(hostData.canDrop) as PlanCanDropFn | undefined, rowLockText), [hostData.canDrop, rowLockText]);
    // Whether the canvas takes a write now: no run's call is out, and what it shows is no window being replaced.
    const takesWrites = !locked && !retained;
    // The tools (#1541, U10): Connect is offered while a link kind is edited here and draws its links — one past the cap
    // draws none, so a link Connect drew there would draw nowhere — and the canvas takes a write; what the viewer holds
    // is kept under the Plan's `id`, and held as the Plan offers it.
    const [heldTools, pickTools] = usePlanTools(keys.tools);
    const connectableKinds = useMemo(() => (!takesWrites ? NO_LINK_KINDS
        : editableLinkKinds(linkKinds).filter((kind) => !linksOverCap.some((over) => stringEqual(over.kind, kind.key)))), [linkKinds, takesWrites, linksOverCap]);
    const connectable = useMemo((): readonly LinkChoice[] => (connectableKinds.length === 0 ? NO_LINK_CHOICES
        : connectableKinds.map((kind) => ({ key: kind.key, name: kind.name }))), [connectableKinds]);
    const tools = useMemo(() => planToolsInForce(heldTools, connectable.map((link) => link.key)), [heldTools, connectable]);
    // The template the library holds for each link kind (#1541, U10), the viewer's while the Plan is mounted: a link drawn
    // takes its values for every field but its ends, and their types' defaults with none held. A click on the one held
    // lets it go.
    const [heldTemplates, setHeldTemplates] = useState<ReadonlyMap<string, string>>(NO_HELD_TEMPLATES);
    const holdTemplate = useCallback((slot: string, key: string) => setHeldTemplates((was) => {
        const next = new Map(was);
        const held = was.get(slot);
        if (held !== undefined && stringEqual(held, key)) next.delete(slot);
        else next.set(slot, key);
        return next;
    }), []);
    const linkValues = useCallback((slot: string): Uint8Array | undefined => {
        const held = heldTemplates.get(slot);
        if (held === undefined) return undefined;
        return linkKinds.find((kind) => stringEqual(kind.key, slot))?.templates.find((template) => stringEqual(template.key, held))?.values;
    }, [heldTemplates, linkKinds]);
    // The inspector's Connect to… draws a link through the event kinds' drag, by the rules Connect's own drag is held to.
    const toolsChrome = useMemo((): PlanToolsChrome | undefined => (connectable.length === 0 ? undefined : {
        held: tools, links: connectable, kinds: connectableKinds, pick: pickTools,
        refusal: (kind, from, to) => {
            const verdict = eventDragRef.current?.link(kind, from, to);
            return verdict === undefined || verdict.allowed ? undefined : verdict.caption ?? "";
        },
        draw: (kind, from, to) => eventDragRef.current?.linkEvents(kind, from, to) === true,
        templates: heldTemplates, holdTemplate,
    }), [connectable, connectableKinds, tools, pickTools, heldTemplates, holdTemplate]);
    // What Connect draws while it is held (#1541, U10): the kind its menu chose, and the Plan's `canConnect`, which
    // hears the kind and the two events — its answers kept while it is the same function.
    const connectVeto = useMemo(() => connectVetoOf(canConnect, (key: string) => {
        const ref = parseEventRef(key);
        return ref.success ? ref.value : undefined;
    }, "Plan"), [canConnect]);
    const connecting = useMemo((): PlanConnecting | undefined => {
        const held = tools.link;
        const kind = tools.tool === "connect" && held !== undefined ? linkKinds.find((one) => stringEqual(one.key, held)) : undefined;
        return kind === undefined ? undefined : { kind, veto: connectVeto };
    }, [tools, linkKinds, connectVeto]);
    // Each kind's source's indexes (#1710): a drop under rows writes the rows it lands under into the event, where a series
    // index in time order among them reads it under them. The same function while the sources hold.
    const sourceIndexes = useCallback((slot: string) => eventParts.find((p) => stringEqual(p.kind.key, slot))?.part.config.indexes ?? NO_INDEXES,
        [eventParts]);
    const eventDrag = usePlanEventDrag({
        kinds, landings, tabs, keys, editing: eventEditing, indexes: sourceIndexes, veto, connect: connecting, connectVeto, linkValues, scale, words, store: editStore,
        rowOf: (key) => indexRef.current?.byKey.get(key),
        resource: (ref) => resourceRowsRef.current?.byRef.get(scheduleCellId(ref.kind, ref.key)), resourceKey,
        selected: () => controller.getSnapshot().store.ui.elements,
        select: (selected, row) => {
            controller.selectEvents(selected, row ?? null);
            // A scheduled backlog card unmounts at its origin. Hand focus to
            // the dropped event through the same path as a keyboard drop.
            const first = selected[0];
            if (row !== undefined && first !== undefined) editStore.focusAfterDraw(row, first);
        },
    });
    eventDragRef.current = eventDrag;
    const onDrag = useCallback((event: DragEventValue, meta?: DragMeta): PlanDropAnswer => {
        // Nothing lands while a run of the optimiser is out (R2).
        if (locked) return false;
        if (event.type === "add") {
            // A card on an event kind's row is the event kinds'; on `data`'s, its session's.
            const row = indexRef.current?.byKey.get(event.value.into.row);
            if (eventDrag !== undefined && row !== undefined && eventDrag.target(row) !== undefined) return eventDrag.dropCard(event);
            return draftDrop(event);
        }
        // An element returned to the Backlog tab: unscheduled (#1196).
        if (event.type === "remove") return eventDrag !== undefined && meta?.library !== undefined && eventDrag.returnElement(event, meta.library);
        if (event.type !== "move" && event.type !== "resize") return false;
        const { grab, proposal } = editStore;
        editStore.disarm();
        // Connect held (#1541, U10): the drop draws a link to the event it landed on, and moves nothing — announced as the
        // link it drew, never as the element dropped (#1680's review).
        if (eventDrag?.connecting === true) {
            return event.type === "move" && grab !== null && eventDrag.isEvent(grab.movable)
                && eventDrag.connectElement(grab.movable, getSomeorUndefined(event.value.to.event));
        }
        const row = event.type === "move" ? event.value.to.row : event.value.event.row;
        if (grab === null || proposal === null || proposal.rowKey !== row || unmoved(grab.movable, proposal)) return false;
        const request: PlanMoveRequest = {
            key: grab.movable.key, from: grab.movable.rowKey, to: proposal.rowKey, span: proposal.span,
            origin: event.type === "resize" ? "resize" : originOf(grab.movable, proposal).kind,
            label: grab.movable.label, element: grab.movable, units: proposal.units, fine: proposal.fine, lane: proposal.lane,
        };
        return eventDrag !== undefined && eventDrag.isEvent(grab.movable) ? eventDrag.moveElement(request) : draftMove(request);
    }, [draftDrop, draftMove, editStore, eventDrag, locked]);
    // No drop target, no grip and no event drag while a run's call is out (R2).
    const rowDrop = usePlanDropTarget(value, data.sources, panel ?? NO_PANEL, onDrag, editing.available && !locked, locked ? undefined : eventDrag, veto);

    // ── The body ──────────────────────────────────────────────────────────
    // A row of a paged source's evicted window has a place the canvas knows: a links focus counts it with its role, and
    // its links end where it is (#1680's review). The driver's, read as the paging moves — which renews the body.
    const placed = useCallback((key: RowKey) => paged && controller.placeOf(key) !== undefined, [paged, controller]);
    // A links focus opens the rules its family's lanes and one-row captions take into bands of their tracks (#1680's
    // review), planned from where the elements draw across the plot — the rows' width less the gutter's and the rail's,
    // as the links layer measures it — at the weights its ribbons draw at. A click opens the focus, and its effects run
    // before the frame paints, so the first frame has the width. The reading is kept as the focus goes, read only under
    // one: a focus that goes commits once (#815).
    // A canvas that always draws its links reads it as it opens.
    const rowsWidth = useElementWidth(frameFills ? scrollElRef : focusBodyRef, view.focus?.kind === "links" || linksAlways, true);
    const plotPx = rowsWidth !== undefined ? rowsWidth - gutterW - railPx : 0;
    const laneFamily = focusCtx?.kind === "links" ? focusCtx.links?.family : undefined;
    const lanes = useMemo(() => {
        if (focusCtx === undefined || laneFamily === undefined || focusVisibleKeys === undefined || scale === undefined || plotPx <= 0) return undefined;
        return planFocusLanes({
            links: data.links, order: focusGatheredKeys(index, focusCtx.key, laneFamily), visibleKeys: focusVisibleKeys,
            element: linkedElementOf, scale, plot: { left: gutterW, width: plotPx }, geometry,
        });
    }, [focusCtx, laneFamily, focusVisibleKeys, plotPx, data.links, index, linkedElementOf, scale, gutterW, geometry]);
    const body = usePlanBody(visible, index, derived, paging, focusCtx, heightCtx, dense, chartsExpanded, placed, lanes?.plan.bands, tree?.items);
    // Re-check whether the host bounds the canvas whenever the rows' total
    // height moves (#1805), before paint: paged windows landing into a bounded
    // host switch to bounded in the same commit without waiting on ResizeObserver.
    const bodyExtent = useMemo(() => body.heights.reduce((sum, h) => sum + h, 0), [body.heights]);
    const checkHostBound = hostBound.check;
    const seenExtent = useRef(bodyExtent);
    useLayoutEffect(() => {
        if (seenExtent.current === bodyExtent) return;
        seenExtent.current = bodyExtent;
        if (!frameFills && hasBody) checkHostBound();
    }, [bodyExtent, frameFills, hasBody, checkHostBound]);
    const target = usePlanScrollTarget(body.items, index, derived, scroll);
    // The rows' pitch where a run stands for rows not read yet (#1398, CL2): the height most resident rows draw at —
    // a two-line row's 42, a span row's 32 — else the default row's.
    const runPitch = useMemo(() => {
        const seen = new Map<number, number>();
        let pitch = geometry.row;
        let most = 0;
        body.items.forEach((item, i) => {
            const h = body.heights[i];
            if (item.kind !== "row" || h === undefined) return;
            const n = (seen.get(h) ?? 0) + 1;
            seen.set(h, n);
            if (n > most) { most = n; pitch = h; }
        });
        return pitch;
    }, [body.items, body.heights, geometry.row]);
    // ── The links layer (R1, #818) ────────────────────────────────────────
    // Its ribbons are laid out from THIS body — the heights the frame lays the
    // rows out at — and drawn in the rows' own coordinates, so they follow a
    // collapse or a landing window in the same render as the rows do.
    // Always drawn (`links`), they are every link whose two elements the rows hold, over the rows as they stand: none is
    // gathered, no rule opens for a lane, and a row folded away takes its links with it. An expand focus, which strips
    // the rows around its own, draws none.
    const linksFocus = view.focus?.kind === "links";
    const everyLink = useMemo(() => (!linksAlways || view.focus !== null ? undefined : {
        links: data.links.filter((link) => linkedElementOf(rowKeyOf(link.from.row), link.from.run) !== undefined
            && linkedElementOf(rowKeyOf(link.to.row), link.to.run) !== undefined),
        rows: new Set(index.byKey.keys()),
    }), [linksAlways, view.focus, data.links, linkedElementOf, index]);
    const linksDrawn = linksFocus || (everyLink !== undefined && everyLink.links.length > 0);
    const linkRowKeys = focusVisibleKeys ?? everyLink?.rows;
    const ribbonRows = useMemo(
        () => (linksDrawn ? ribbonBody(body.items, body.heights, geometry) : undefined),
        [linksDrawn, body.items, body.heights, geometry]);
    // The links stand back from each bar's label (#1680's review): laid out from the model as the bars draw it.
    const standBack = useMemo(
        () => (ribbonRows !== undefined && scale !== undefined && plotPx > 0
            ? labelBoxes(ribbonRows, (key) => index.byKey.get(key), scale, { left: gutterW, width: plotPx })
            : undefined),
        [ribbonRows, index, scale, gutterW, plotPx]);
    // A pinned row renders in the header, above every body row; a row of an
    // evicted paged window sits where its window does in its block's band
    // (#823) — or, its band folded with the links focus's other rows, at the
    // band they fold into (#1680's review); a row never seen has no place,
    // and its edges are not drawn.
    const pinnedKeys = useMemo(() => new Set(pinned.map((v) => v.row.key)), [pinned]);
    // (A band moves only with the body, so the ribbons' body is what renews it.)
    const beyond = useCallback((key: string): RibbonBeyond | undefined => {
        if (pinnedKeys.has(key)) return { off: "above" };
        const place = paged ? controller.placeOf(key) : undefined;
        return place !== undefined && ribbonRows !== undefined ? placedBeyond(place, ribbonRows) : undefined;
    }, [pinnedKeys, paged, controller, ribbonRows]);
    // What a bounded frame's view is read from — its scroll element and the
    // sticky chrome above its rows.
    const frameRefs = useMemo(() => ({ scrollElRef, headerRef }), [scrollElRef, headerRef]);
    // ── The focus across a landing (#1398, CL10) ──────────────────────────
    // Fetch, then move: a keyboard move past the rows read waits on the item it set out from, never on the run — its
    // intent, served once the rows land (`navIntent`, below). A run holding the focus — a click into it — owes it to the
    // first of its rows the view shows once they land, and a key pressed on it waits for them (`owedFocus`'s `waits`).
    // Every key that moves through the rows pressed while a move waits — on the run, or on the row the move set out
    // from — waits with it, in the order pressed, and goes on once the rows are in: none is lost (#1398, CL10).
    // A focused item a landing takes off the canvas leaves the focus on the canvas's surface, never the page's body: an
    // intent waiting takes it on from there, a run owed it does as above, and a row taken off owes it to the first row
    // the view shows. What the view shows takes what is owed as it is reported at rest (`takeOwed`). A key that moves
    // through the rows, pressed on the surface while it holds what is owed, waits as one pressed on the run does — a
    // run the click focused can leave the frame before its rows come, when windows the page still holds land at once
    // beside it as the view comes to rest (`surfaceKey`).
    const navIntent = useRef<{ holder: string; intent: PlanNavIntent; then: readonly PlanWaitKey[] } | null>(null);
    const owedFocus = useRef<{ band: PlanBand | undefined; waits: readonly PlanWaitKey[] } | null>(null);
    const takeOwed = useRef<(shown: readonly PlanBodyItem[]) => void>(() => undefined);
    // The paged rows in view, once the scroll rests (#1039): the reader of the kinds' cells reads the blocks around them
    // — under the narrowing their windows are (#1344), so a choice's reads none for the last one's rows standing in. They are
    // the rows the view shows, never the overscan mounted beside them, and a view showing a run not read yet and no row read
    // leaves the span standing — while one whose paged rows stand for no resource, group rows alone with every group
    // folded, reports a span of no row, for which no row's events are read (#1795, `shownCellSpan`).
    const pagingOrigin = tree !== undefined ? tree.origin : paging.origin;
    const pagingNarrowing = tree !== undefined ? tree.narrowing : paging.narrowing;
    // Until the view has reported its rows at rest, the reader takes what is laid out (#1795, #1813): a span of no row
    // while no paged row shown stands for a resource — none landed yet, every group folded on desktop, or the narrow list
    // showing group cards alone — so opening folded or on the Groups tab reads no row's events ahead of a resource card.
    const opensOnNoRow = useMemo(() => {
        if (!paged) return false;
        const isPagedResource = (row: PlanRowValue) => row.id.type === "entry"
            && pagingOrigin.has(row.key) && readPathOf(row, landings, (key) => index.byKey.get(key)).length > 0;
        return narrow
            ? !narrowShown.some(isPagedResource)
            : !body.items.some((item) => item.kind === "row" && isPagedResource(item.row.row));
    }, [paged, narrow, narrowShown, body.items, pagingOrigin, landings, index]);
    const openingSpan = useMemo((): ScheduleCellSpan | undefined => (opensOnNoRow ? { runs: [], narrowing: pagingNarrowing } : undefined),
        [opensOnNoRow, pagingNarrowing]);
    // How many entries each of those windows holds (#1714): the root's, as the driver pages by it.
    const pagingWindowEntries = treeSeam !== undefined ? Math.max(1, Number(treeSeam.lanePageSize)) : paging.windowEntries;
    const treeReportViewport = tree?.reportViewport;
    const reportRange = usePlanRangeReport(body.items, body.heights, controller, pagingOrigin, pagingWindowEntries);
    const onRangeChange = useCallback((
        range: { startIndex: number; endIndex: number }, isScrolling: boolean, center?: { index: number; withinPx: number },
        shown?: { startIndex: number; endIndex: number },
    ) => {
        reportRange(range, isScrolling, center, shown);
        if (treeReportViewport !== undefined) {
            const leadItem = body.items[range.startIndex];
            const readScroll = leadItem?.kind === "band";
            treeReportViewport(
                range, body.items, body.heights,
                scrollElRef.current?.clientHeight,
                readScroll ? scrollElRef.current?.scrollTop : undefined,
            );
        }
        if (isScrolling) return;
        const inView: { key: string; path: readonly string[]; slot?: string | undefined }[] = [];
        const rows: PlanRowValue[] = [];
        // The rows shown in their places in the walk, and those a links focus gathers apart from it (#1680).
        const walked: PlanRowValue[] = [];
        const apart: string[] = [];
        const bands: PlanBandInView[] = [];
        let notRead = false;
        let run = false;
        for (let i = shown?.startIndex ?? 0; shown !== undefined && i <= shown.endIndex; i++) {
            const item = body.items[i];
            if (item?.kind === "row") {
                rows.push(item.row.row);
                if (item.row.gathered === undefined) walked.push(item.row.row);
                else apart.push(item.row.row.key);
            }
            // Each row by the resource its events are read by: a row beneath a resource, by the one it stands beneath.
            if (item?.kind === "row" && item.row.row.id.type === "entry") {
                const hit = readLandingOf(item.row.row, landings, (key) => indexRef.current?.byKey.get(key));
                inView.push({ key: item.row.row.key, path: hit?.path ?? [], ...(hit !== undefined && { slot: hit.slot }) });
            }
            else if (item?.kind === "band" || item?.kind === "failed") notRead = true;
            // A run whose windows are on their way: the view waits for them.
            if (item?.kind === "band" && item.band.loading !== undefined) run = true;
            // A group's own row, or a section's header, declaring no summary of its own counts the events beneath it (#1716).
            const row = item?.kind === "row" ? item.row.row : undefined;
            if (row !== undefined && row.kind.type === "group" && row.kind.value.summary.type === "none") {
                bands.push({ key: row.key, series: row.id.value.series, path: row.id.value.path });
            }
        }
        // Keep the sticky parent group's counts live while scrolled beneath its band (#1818):
        // cache hit when already scrolled past at the same zoom/filters, fetched on zoom/filter/reload.
        const topItem = shown !== undefined ? body.items[shown.startIndex] : undefined;
        if (topItem?.kind === "row" && topItem.row.gathered === undefined && topItem.row.row.parent.type === "some") {
            const parent = indexRef.current?.byKey.get(topItem.row.row.parent.value);
            if (parent !== undefined && parent.kind.type === "group" && parent.kind.value.summary.type === "none"
                && !bands.some((b) => stringEqual(b.key, parent.key))) {
                bands.unshift({ key: parent.key, series: parent.id.value.series, path: parent.id.value.path });
            }
        }
        cellSpans.set(shownCellSpan(inView, notRead, cellSpans.get(), pagingOrigin, pagingNarrowing));
        bandSpans.set(bands);
        // And the rows whose nested series the reader reads around them (#1438): a view showing none stays as it was. A
        // links focus's gathered rows it reads by themselves, wherever the walk lays them out; and the focus's other
        // rows close over them, so the stretch of the walk shown counts the rows the walk lays out among them.
        if (rows.length > 0) {
            nestedViews.set(nestedViewShown(walked, apart, focusCtx?.kind === "links" ? visible.map((v) => v.row) : undefined));
        }
        // What the view waits for now, as it rests (#1398, CL3): a run on its way, or rows whose cells have not landed. A
        // run is held here only where its rows' cells are read after it; elsewhere the driver's own `viewLoading` says it,
        // in the commit that lands it, so a window landing stays one commit.
        rowsInView.current = rows;
        awaitInView(unread !== undefined && run, unread !== undefined && rows.some(unread));
        // What the view shows takes a focus a landing owes it.
        takeOwed.current(shown === undefined ? [] : body.items.slice(shown.startIndex, shown.endIndex + 1));
    }, [reportRange, treeReportViewport, body.items, body.heights, pagingOrigin, pagingNarrowing, cellSpans, bandSpans, nestedViews, unread, awaitInView, landings, focusCtx, visible]);
    // Scroll anchoring (#878): the row at the top of the view keeps its place
    // when rows above it change height or count — a window landing above at a
    // height its estimate missed. An unloaded band never anchors: rows landing
    // below it move its top, and after a rebase the same band stands for other
    // elements.
    const anchorable = useCallback((i: number) => body.items[i]?.kind !== "band", [body.items]);
    // The sticky parent (#823): while the row at the top of the view nests
    // under a parent whose own row has scrolled off, that parent — and, on a
    // deep tree, the path to it — is pinned under the header. The same inline
    // and paged: a paged window holds its entries whole, and a section's
    // header is a fixed block, so a row's parent is always on the canvas. A row
    // a links focus gathers stands under its role's band, which its sub line
    // names its parents beside (#1680's review): it pins nothing.
    const itemIndex = useMemo(() => {
        const m = new Map<string, number>();
        body.items.forEach((it, i) => m.set(bodyItemKey(it), i));
        return m;
    }, [body.items]);
    const stickyParent = useCallback((top: number): ReactNode => {
        const item = body.items[top];
        if (item?.kind !== "row" || item.row.gathered !== undefined || item.row.row.parent.type !== "some") return null;
        const parent = index.byKey.get(item.row.row.parent.value);
        // Its own row still in view (or below): nothing to pin.
        const at = parent !== undefined ? itemIndex.get(rowItemKey(parent.key)) : undefined;
        if (parent === undefined || (at !== undefined && at >= top)) return null;
        const path: PlanRowValue[] = [];
        for (let up = parent.parent; up.type === "some";) {
            const row = index.byKey.get(up.value);
            if (row === undefined) break;
            path.unshift(row);
            up = row.parent;
        }
        return (
            <PlanStickyParent key={parent.key} parent={parent} path={path} styles={styles} gridTemplate={gridTemplate}
                memberCount={derived.groupMembers.get(parent.key)}
                partial={partial === true && spansWindows(parent)}
                onGo={() => controller.focusItem(rowItemKey(parent.key), "start")} />
        );
    }, [body.items, index, itemIndex, styles, gridTemplate, derived, partial, controller]);
    // After EVERY commit: what the canvas now shows. A jump keeps the viewport
    // until its landed target has been on screen for a commit — the one in
    // which the frame scrolled to it — so the reports that commit's render made
    // from the OLD position cannot rebase the run back (#812).
    useEffect(() => { controller.committed(paging); });
    // The scroll anchor (#813): placed against the body once it can be — a
    // paged canvas may first jump to the window its row came from — or, the
    // source counted empty, settled with nothing to place (#1398).
    useEffect(() => {
        if (anchor.phase !== "settled") controller.placeAnchor(body.items, frameFills && !narrow);
    }, [controller, anchor.phase, body.items, frameFills, narrow, paging.total, paging.replacing, paging.seq]);
    const onAnchorChange = useCallback(
        (at: { index: number; offset: number }) => controller.anchorChanged(at, body.items),
        [controller, body.items]);
    // The narrow list's side of the paging loop (#812): it has no virtualizer,
    // so it reports the last row card on screen, and its load-more asks every
    // block with more for the window past its resident run (#823) — the list
    // ends with the last block's unloaded run.
    const narrowPaging = useMemo<PlanNarrowPaging | undefined>(() => {
        if (!paged) return undefined;
        const more = paging.blocks.filter((b) => b.tail !== undefined);
        return {
            tail: more[more.length - 1]?.tail,
            // What the list's `N more rows` counts past its rows read: the source's, never what has loaded (#1398).
            beyond: paging.total === undefined || paging.replacing ? undefined : more.reduce((n, b) => n + bandElements(b.tail!), 0),
            onViewport: (key: string) => controller.reportViewport({ kind: "row", key }, false),
            onLoadMore: () => {
                for (const b of more) controller.reportViewport({ kind: "band", block: b.index, at: "tail" }, false);
            },
        };
    }, [paged, paging.blocks, paging.total, paging.replacing, controller]);
    // What the narrow list's Measures tab counts over a paged source (#1398, ruled 27 Oct 2026, "Exact where it can be"):
    // the source's count times the chart rows each of its entries makes across the paged blocks, beside the chart rows
    // of the blocks no entry makes — where every entry makes as many (`PlanPagedBlock.charts`); not counted where some
    // block's entries make no fixed number of them; nothing yet while the source has not counted itself, or a new
    // narrowing's rows are read. Never what has loaded.
    const pagedMeasures = useMemo((): number | "notCounted" | undefined => {
        if (!paged || paging.replacing || paging.total === undefined) return undefined;
        let each = 0;
        for (const block of paging.blocks) {
            if (block.fixed) continue;
            if (block.charts === undefined) return "notCounted";
            each += block.charts;
        }
        const fixed = rows.filter((row) => paging.blocks[row.block]?.fixed === true && row.kind.type === "chart").length;
        return paging.total * each + fixed;
    }, [paged, paging.replacing, paging.total, paging.blocks, rows]);
    // What the toolbar reports (#811) — everything the canvas carried on past.
    // The event kinds' rows that could not be read are said on the footer's
    // line, with Retry, and only there (#1398): a read's failure is said once,
    // never as a "… unavailable" status. The narrow list has no scroll target,
    // so there the rows chip states the count without offering to seek.
    const sourceError = paging.sourceError;
    const diagnostics = useMemo<PlanDiagnostics>(() => ({
        skipped: derived.diagnostics.size,
        onSeekSkipped: target.firstSkipped !== undefined && !narrow ? controller.seekSkipped : undefined,
        sourceError,
        searchError: seek.searchError ?? findError,
        truncatedAt: scale?.truncated?.shown,
    }), [derived.diagnostics, target.firstSkipped, narrow, controller, sourceError, seek.searchError, findError, scale]);

    // The element-click funnel, when the root declares `onElementClick` (#824)
    // — the controller reports a click to the LATEST root's.
    const clickable = data.onElementClick.type === "some";
    const resolvers = useMemo<PlanResolvers>(
        () => ({ onElementClick: clickable ? controller.elementClick : undefined }),
        [clickable, controller]);
    // What the elements select by (#1197): an event kind's element, its event — and the link of a link kind edited here,
    // its row (#1541, U10), whose key names its kind's slot as an event's names its kind's. A kind read only draws its
    // links as links built in code are drawn: none selects.
    const selectable = useMemo(() => selectableOf([...(eventKinds ?? []), ...editableLinkKinds(linkKinds).map((kind) => kind.key)]),
        [eventKinds, linkKinds]);
    // The rows a resource the canvas does not hold is read from.
    const rowsDrawn = data.rows;
    // Every row the slice's `rows` source narrows (#1541): where one the narrowing leaves out is read by its key.
    const rowsUnnarrowed = getSomeorUndefined(data.unnarrowed);
    // The resources the canvas holds (#1541): each landing row, by its series and the last step of its path — as the cells'
    // reader names them — and each series' in the canvas's order.
    const resourceRows = useMemo(() => {
        const slots = new Set(landings.map((landing) => landing.key));
        const byRef = new Map<string, PlanRowValue>();
        const bySeries = new Map<string, PlanRowValue[]>();
        for (const row of index.rows) {
            if (row.id.type !== "entry" || !slots.has(row.id.value.series)) continue;
            const key = resourceKeyOf(row.id);
            if (key === undefined) continue;
            const series = row.id.value.series;
            byRef.set(scheduleCellId(series, key), row);
            const list = bySeries.get(series);
            if (list === undefined) bySeries.set(series, [row]);
            else list.push(row);
        }
        return { byRef, bySeries };
    }, [index, landings]);
    resourceRowsRef.current = resourceRows;
    // A resource's landing row (#1541), and one the canvas does not hold named by its landing row read by its key
    // (#1199, #1541) — the rows as the canvas draws them, its drafts in place, and one the slice's `rows` source leaves
    // out, which they never find, among every row the source narrows. Each is its own function, the same while what it
    // reads is, so a pane's names are made again as the rows move and never as a draft, the scale or a derivation does.
    const resource = useCallback<PlanCanvasInspect["resource"]>((ref) => resourceRows.byRef.get(scheduleCellId(ref.kind, ref.key)), [resourceRows]);
    // The events the canvas draws (#1541, U10), each once, in the rows' order, with their kinds' slots: read off the rows
    // once as they move, not each time the inspector asks.
    const drawnEvents = useMemo(() => {
        const seen = new Set<string>();
        const out: { readonly kind: string; readonly key: string }[] = [];
        for (const row of index.rows) {
            for (const key of elementKeys(row)) {
                if (seen.has(key)) continue;
                seen.add(key);
                const ref = parseEventRef(key);
                if (ref.success) out.push({ kind: ref.value.kind, key });
            }
        }
        return out;
    }, [index]);
    const resourceByKey = useCallback<PlanCanvasInspect["resourceByKey"]>((ref) => {
        const landing = landingsByKey.get(ref.kind);
        const drawn = landingNameByKey(rowsDrawn, landing, ref.key);
        const left = drawn.type === "some" && drawn.value.type === "none";
        return left && rowsUnnarrowed !== undefined ? landingNameByKey(rowsUnnarrowed, landing, ref.key) : drawn;
    }, [landingsByKey, rowsDrawn, rowsUnnarrowed]);
    // Resident rows grouped by top-level entry key, and a codec to derive any unloaded entry's rows from `recordSliceRows` (#1815).
    const rowsByEntry = useMemo(() => {
        const map = new Map<string, PlanRowValue[]>();
        for (const row of index.rows) {
            if (row.id.type !== "entry") continue;
            const key = row.id.value.path[0];
            if (key === undefined) continue;
            const list = map.get(key);
            if (list === undefined) map.set(key, [row]);
            else list.push(row);
        }
        return map;
    }, [index]);
    const entryCodec = useMemo(() => {
        const type = getSomeorUndefined(hostData.rowsEntryType);
        const derive = getSomeorUndefined(hostData.rowsOfEntry);
        if (type === undefined || derive === undefined) return undefined;
        const entryType = fromEastTypeValue(type);
        const cacheable = entryType.type === "Struct" || entryType.type === "Array" || entryType.type === "Dict"
            || entryType.type === "Set" || entryType.type === "Variant";
        return {
            keys: planRowKeys(hostData.rowsKeyType),
            encode: encodeBeast2For(entryType) as (value: unknown) => Uint8Array,
            derive,
            cache: cacheable ? new WeakMap<object, readonly PlanRowValue[]>() : undefined,
            wholeCache: new WeakMap<Uint8Array, readonly PlanRowValue[]>(),
        };
    }, [hostData.rowsEntryType, hostData.rowsOfEntry, hostData.rowsKeyType]);
    // Under the folds (#1847) an entry's rows the canvas holds are those that show and those directly beneath them: every
    // one of them is read whole by its key, as one not held is, where the rows can be read so (through a slice's part or
    // the nested seam's whole-row reader on a bare Record.bind).
    const residentWhole = !(lazySeam && !narrow) || (rowsPart === undefined && whole === undefined) || entryCodec === undefined;
    const entryRows = useCallback<PlanCanvasInspect["entryRows"]>((entryKeys) => {
        const out = new Map<string, readonly PlanRowValue[]>();
        const missing: string[] = [];
        const seen = new Set<string>();
        for (const key of entryKeys) {
            if (seen.has(key)) continue;
            seen.add(key);
            const resident = residentWhole ? rowsByEntry.get(key) : undefined;
            if (resident !== undefined) out.set(key, resident);
            else missing.push(key);
        }
        if (missing.length === 0) return out;
        if (rowsPart !== undefined && entryCodec !== undefined) {
            const valid: { readonly text: string; readonly key: unknown }[] = [];
            for (const text of missing) {
                const parsed = entryCodec.keys.keyOf(text);
                if (parsed !== undefined) valid.push({ text, key: parsed });
            }
            if (valid.length > 0) {
                const read = recordSliceRows(rowsPart, valid.map((one) => one.key));
                if (read.type === "some") {
                    valid.forEach((one, i) => {
                        const entry = read.value[i];
                        if (entry === undefined || entry.type !== "some") return;
                        const raw = entry.value;
                        const cached = entryCodec.cache?.get(raw as object);
                        if (cached !== undefined) { out.set(one.text, cached); return; }
                        const derivedRows = canvasRowsOf(entryCodec.derive(one.text, entryCodec.encode(raw)));
                        entryCodec.cache?.set(raw as object, derivedRows);
                        out.set(one.text, derivedRows);
                    });
                }
            }
            return out;
        }
        if (whole !== undefined && entryCodec !== undefined) {
            const valid = missing.filter((text) => entryCodec.keys.keyOf(text) !== undefined);
            if (valid.length > 0) {
                const read = whole.readAll(valid);
                if (read.type === "some") {
                    for (const text of valid) {
                        const entry = read.value.get(text);
                        if (entry === undefined || entry.type !== "some") continue;
                        const bytes = entry.value;
                        const cached = entryCodec.wholeCache.get(bytes);
                        if (cached !== undefined) { out.set(text, cached); continue; }
                        const derivedRows = canvasRowsOf(entryCodec.derive(text, bytes));
                        entryCodec.wholeCache.set(bytes, derivedRows);
                        out.set(text, derivedRows);
                    }
                }
            }
            return out;
        }
        if (entryCodec !== undefined) {
            for (const text of missing) {
                const drawn = entryRowsByKey(rowsDrawn, text, entryCodec.keys);
                const left = drawn.type === "some" && drawn.value.type === "none";
                const resolved = left && rowsUnnarrowed !== undefined ? entryRowsByKey(rowsUnnarrowed, text, entryCodec.keys) : drawn;
                if (resolved.type === "some" && resolved.value.type === "some") out.set(text, resolved.value.value);
            }
        }
        return out;
    }, [rowsByEntry, rowsPart, whole, entryCodec, rowsDrawn, rowsUnnarrowed, residentWhole]);
    // What the inspector reads of the rows (#1197): a row, what it draws at a bucket — as the canvas draws it — and a
    // resource's landing row, a series' every one only where the canvas holds them all.
    const inspect = useMemo<PlanCanvasInspect>(() => ({
        row: (key) => index.byKey.get(key),
        valueAt: (key, at) => {
            const row = index.byKey.get(key);
            return row === undefined || scale === undefined ? undefined : rowValueAt(row, derived, scale, words, at);
        },
        resource,
        resourceKey,
        resourceByKey,
        entryRows,
        resources: (landing) => (paged ? undefined : resourceRows.bySeries.get(landing) ?? NO_RESOURCE_ROWS),
        // The events the canvas draws of the kinds given (#1541, U10), each once, in the rows' order.
        events: (slots) => drawnEvents.filter((one) => slots.some((slot) => stringEqual(slot, one.kind))).map((one) => one.key),
        // What the session the rows save through refuses of the entry a row came from (#1541, U5), read as the pane draws:
        // a read-only row, an Unassigned row, or a Plan whose rows save through none, has none.
        refusals: (key) => {
            const at = sourceEntries.get(key);
            return at === undefined || !editing.enabled ? NO_REFUSALS : sessionEntryRefusals(editing.session, at);
        },
        origin: (key) => {
            const row = index.byKey.get(key);
            return row === undefined ? undefined : entryOrigin(row.id);
        },
    }), [index, derived, scale, words, resource, resourceKey, resourceByKey, entryRows, resourceRows, paged, drawnEvents, sourceEntries, editing.enabled, editing.session, entryOrigin]);
    // Events selected from the frame (#1198) — the overlaps chip's pair, the
    // inspector's banner, a duplicate the inspector made (#1194): on the row
    // given, else the row that draws the first, which the controller brings
    // into view; none when no row on the canvas draws it. The rows are this
    // render's, read as the frame selects: the same function as windows land,
    // so the frame's toolbar items it reaches are made again only as what
    // they show moves (#1398, CL9).
    const selectEvents = useCallback((keys: readonly string[], row?: RowKey) => {
        const first = keys[0];
        if (first === undefined) {
            const selectedRow = controller.getSnapshot().store.ui.selected;
            controller.selectEvents([], null);
            // Delete can unmount either the focused event or its inspector
            // button. Keep Undo and the grid's keyboard navigation reachable.
            if (selectedRow !== null) controller.focusItem(rowItemKey(selectedRow));
            return;
        }
        controller.selectEvents(keys, row ?? indexRef.current?.rows.find((r) => holdsElement(r, first))?.key ?? null);
    }, [controller]);
    // A link kind's link removed from the canvas (#1541, U10): the selected link's ×, where its kind is edited here, its
    // session takes a gesture — never while its Save is out — and the canvas takes a write: one step of the history, as
    // Delete's is. The link alone leaves the selection; what was selected beside it stays.
    const unlink = useMemo((): PlanLinkUnlink | undefined => (linkKinds.length === 0 ? undefined : {
        can: (key) => {
            const named = kindLinkOf(linkKinds, key);
            return takesWrites && named !== undefined && linkKindEdits(named.kind)
                && eventEditing.available(named.kind.key)
                && eventEditing.locked(named.kind.key, named.id) === undefined;
        },
        run: (key) => {
            const named = kindLinkOf(linkKinds, key);
            if (named === undefined || !takesWrites) return;
            if (removePlanEvents([key], eventEditing, linkStepLabel("Delete", [named.kind])) === undefined) return;
            const ui = controller.getSnapshot().store.ui;
            selectEvents(ui.elements.filter((one) => !stringEqual(one, key)), ui.selected ?? undefined);
        },
        label: (key) => words.m.linkRemove({ name: lowerWord(kindLinkOf(linkKinds, key)?.kind.name ?? "") }),
    }), [linkKinds, takesWrites, eventEditing, selectEvents, controller, words]);
    // What every row of this render shares (#616: per-row facts are computed
    // from it, and each row's memo skips unless ITS facts moved).
    const marks = editing.marks;
    // Where each open group ends (#949) — its last visible member's rule.
    const groupEnds = useMemo(() => groupEndsOf(body.items), [body.items]);
    // A row a gesture waits on, read whole, and every row above it (#1438): their numbers move once it lands and the
    // gesture drafts, so they draw as in flight meanwhile — an unread row's wash, its plot busy.
    const { inFlight } = editing;
    const rowsInFlight = useMemo((): ReadonlySet<RowKey> => {
        const out = new Set<RowKey>();
        for (const key of inFlight) {
            for (let at: RowKey | undefined = key; at !== undefined && !out.has(at);) {
                out.add(at);
                const parent: PlanRowValue["parent"] | undefined = index.byKey.get(at)?.parent;
                at = parent !== undefined && parent.type === "some" ? parent.value : undefined;
            }
        }
        return out;
    }, [inFlight, index]);
    const unreadOrInFlight = useMemo(() => (rowsInFlight.size === 0 ? unread
        : (row: PlanRowValue) => rowsInFlight.has(row.key) || unread?.(row) === true), [unread, rowsInFlight]);
    const rail = railPx > 0;
    const rowCtx = useMemo<PlanRowContext>(() => ({
        styles, gridTemplate, rail, dense, storageKey, index, derived,
        dispatch: controller.dispatch, chartsExpanded, focusCtx, heightCtx, linkedKeys,
        canExpand, expandBody, expandGutterBody, partial, rowDrop, marks, groupEnds, unread: unreadOrInFlight,
        treeHasChildren: tree?.hasChildren,
    }), [styles, gridTemplate, rail, dense, storageKey, index, derived, controller, chartsExpanded,
        focusCtx, heightCtx, linkedKeys, canExpand, expandBody, expandGutterBody, partial, rowDrop, marks,
        groupEnds, unreadOrInFlight, tree?.hasChildren]);
    // The rows each role band of a links focus gathers, which its caption counts (#1680's review).
    const linkCounts = useMemo(() => focusRoleCounts(body.items), [body.items]);

    // The resolution segment is a TIME-axis affordance; the now instant rides
    // whichever arm the axis declares.
    const resolutions = useMemo(() => axisResolutions(data.axis), [data.axis]);
    // The periods the axis offers, the finest first (#1740): what the window's columns take as its range and the plot's
    // width allow, and so what a table cell's typing reads and its zoom lands on (#1438) — the finest of them. Without a
    // slice no segment and no zoom moves the window: a cell types at the period shown.
    const offered = useMemo(() => axisPeriods(data.axis), [data.axis]);
    const zooms = slices !== undefined ? offered : NO_ZOOMS;
    // The range the brush's resize, or a range drawn anew, sets (#1740): on the edges of the period it takes on the plot
    // as it is laid out when the hand moves.
    const brushed = useCallback((from: number, to: number, held: HeldEnd) =>
        brushedRange(from, to, held, windowHold.plot, offered, PLAN_COLUMN_WIDTHS.floor), [windowHold, offered]);
    const now = useMemo(() => axisNow(data.axis), [data.axis]);
    // What the brush spans beside the window shown while no source holds the window (#1344).
    const stated = useMemo(() => statedWindow(data.axis), [data.axis]);
    // The history (#880, #1194): the frame's history item (#988) over the
    // Plan's one history — `data`'s session and each event kind's — and each
    // session's banners. An issue of `data`'s takes the reader to its entry's
    // first row on the canvas — one its entry placed — and a banner names it
    // by that row; an event kind's selects its event, and its banner names it
    // by its title.
    const rowOfIssue = useCallback(
        (issue: EditIssue) => sourceRows.find((r) => entryOf(r.id) === issue.entry), [sourceRows]);
    const where = useCallback((issue: EditIssue) => rowOfIssue(issue)?.gutter.label ?? rowKeyText(issue.entry), [rowOfIssue, rowKeyText]);
    // The rows an issue's click looks for its entry among: this render's, read as it is clicked.
    const rowOfIssueNow = useRef(rowOfIssue);
    rowOfIssueNow.current = rowOfIssue;
    const kindSessions = eventEditing.sessions;
    // The canvas's one table input (#1436, #1438) — and the cell focus a zoom, or a conflict's Go to, lands on.
    const typingStore = useMemo(() => new PlanTypingStore(), []);
    const scaleNow = useRef(scale);
    scaleNow.current = scale;
    const moveWindowNow = useRef(moveWindow);
    moveWindowNow.current = moveWindow;
    // The field a refusal gone to names, asked of its event's form: ringed there, it takes the keyboard as the form draws
    // it, and so comes into view (`../shared/schedule/field-ask.tsx`).
    const { asks: fieldAsks, request: askField } = useFieldAsks();
    const onIssue = useCallback((issue: EditIssue, path?: PatchPath) => {
        const source = history.sourceOf(issue);
        const kind = source === undefined ? undefined : kindSessions.find((s) => stringEqual(s.key, source));
        if (kind !== undefined) {
            if (issue.entry === "") return;
            // The warning button's issue asks for the field it names; a conflict's Go to, which names its path, for none.
            askField(kind.kind, issue.entry, path === undefined ? issue.field : none);
            selectEvents([printEventRef({ kind: kind.kind, key: issue.entry })]);
            return;
        }
        // A conflict's Go to: the row its path leads to among the canvas's rows (#1438) opened under its folded rows and
        // selected — a crew's, below its works' — the window moved over the instant its path names where it shows
        // another, as many buckets as it shows with the instant's in their middle, and the cell holding the instant
        // focused as the row draws in it, as a zoom's landing focuses it. Over windows made under the folds (#1847) the row
        // may stand levels beneath a row that shows: the rows beneath each row found are made, and the place found again,
        // until it is found no deeper — in the controller's one action, over the rows it holds, those the viewer hides left
        // out as the canvas leaves them out.
        const last: { place: ReturnType<typeof conflictPlaceOf> } = { place: undefined };
        const found = path === undefined ? undefined : controller.revealFound((held) => {
            last.place = conflictPlaceOf(drawnRowsOf(held, rowsHidden), issue.entry, path);
            return last.place?.rows[last.place.rows.length - 1];
        });
        const place = last.place;
        const row = found ?? rowOfIssueNow.current(issue);
        if (row === undefined) return;
        if (found === undefined) controller.revealRow(row.key);
        const shown = scaleNow.current;
        if (place !== undefined && place.at !== undefined && shown !== undefined && shown.kind === "time" && shown.resolution !== undefined) {
            const at = timeInstant(place.at);
            if (shown.bucketOf(at) < 0) {
                const min = shown.offset(shown.floor(at), -Math.floor(shown.n / 2));
                moveWindowNow.current(shown.toNumber(min), shown.toNumber(shown.offset(min, shown.n)));
            }
            typingStore.focusOnZoom({ rowKey: row.key, at: shown.toNumber(at), resolution: shown.resolution });
            controller.dispatch({ t: "row.select", key: row.key });
            controller.showItem(rowItemKey(row.key), "auto");
            return;
        }
        controller.focusItem(rowItemKey(row.key), "auto");
    }, [history, kindSessions, askField, selectEvents, controller, typingStore, rowsHidden]);
    // A conflict below its entry's row named by the rows down to it — `Works 10001 / Crew 1`, never the crew's key —
    // then any steps below them, in words; an event kind's as its banners name it. Named as the popover draws, from the
    // rows the canvas holds: over windows made under the folds (#1847), a row standing beneath a folded row is not held
    // until Go to makes it, and the steps from the deepest row held are named by the path's own words until then.
    const conflictItem = useCallback((issue: EditIssue, path: PatchPath, steps: readonly string[]) => {
        const source = history.sourceOf(issue);
        if (source === undefined || kindSessions.some((s) => stringEqual(s.key, source))) return undefined;
        const place = conflictPlaceOf(indexRef.current?.rows ?? [], issue.entry, path);
        if (place === undefined || place.keys === 0) return undefined;
        return [...place.rows.map((row) => row.gutter.label), ...steps.slice(place.keys)].join(" / ");
    }, [history, kindSessions]);
    // A run's highlight ends with Undo, Apply and Discard; a Redo of its step replays its landing (R9, R16) — and no
    // history action runs while a run's call is out (R2).
    const onHistory = useCallback((action: HistoryAction) => {
        if (locked) return;
        acted(action, history.redoOrigin);
        history.act(action);
    }, [history, locked, acted]);
    const edits = editing.enabled || kinds.length > 0;
    // Each session's banners: `data`'s naming no source, each kind's naming its kind, its issues by its events' titles —
    // each event read as a gesture reads it, where the canvas reads its rows; one its drafts removed, as its record held
    // it; else by its key (#1199, `scheduleIssueName`). The two reads are the same functions while the editing stands, so
    // a window landing makes the banners no new props.
    const readEvent = eventEditing.read;
    const heldEvent = eventEditing.heldEvent;
    const drawnKey = eventEditing.drawnKey;
    const naming = useMemo(() => ({ read: readEvent, heldEvent, drawnKey }), [readEvent, heldEvent, drawnKey]);
    const sessions = useMemo((): readonly PlanSessionBanner[] => {
        const actOn = (key: string) => (action: HistoryAction) => history.actOn(key, action);
        const out: PlanSessionBanner[] = editing.enabled
            ? [{ key: editing.historyKey, session: editing.session, name: undefined, where, onAction: actOn(editing.historyKey) }]
            : [];
        for (const held of kindSessions) {
            const kind = kinds.find((k) => stringEqual(k.key, held.kind));
            // Two kinds over one record share its session, and its banners.
            if (kind === undefined || out.some((s) => stringEqual(s.key, held.key))) continue;
            out.push({
                key: held.key, session: held.session, name: kind.name, onAction: actOn(held.key),
                where: (issue) => scheduleIssueName(naming, kind.key, issue.entry),
            });
        }
        return out;
    }, [editing.enabled, editing.historyKey, editing.session, where, kindSessions, kinds, naming, history]);
    // A conflict's item in the history bar's popover, named as its session's banners name its issues — by this
    // render's rows, read as the popover draws, so a window landing makes the history item no new props (CL9).
    const namingNow = useRef({ sessions, where, inspect });
    namingNow.current = { sessions, where, inspect };
    const historyWhere = useCallback((issue: EditIssue) => {
        const key = history.sourceOf(issue);
        const naming = namingNow.current;
        const held = key === undefined ? undefined : naming.sessions.find((s) => stringEqual(s.key, key));
        return (held?.where ?? naming.where)(issue);
    }, [history]);
    // And its value, where an event's field holds the key of a row or a lane, by that one's name, off the same rows.
    const conflictValue = useMemo(() => scheduleConflictValue({ history, sessions: kindSessions, ...naming }, kinds,
        (kind, field, key, slot) => planConflictName(namingNow.current.inspect, kind, field, key, slot)), [history, kindSessions, naming, kinds]);
    // The events whose rows break their kind's bounds (#1585), by their elements' keys: each element of one wears the warn
    // ring, stored or changed, and a stored one's breach is a warning beside the history's issues, holding no Save, gone
    // to as an issue of its session is. Read by a component of its own (`PlanBoundsReader`, in `provide`), which hands
    // them over only as they move.
    const [breaches, setBreaches] = useState<PlanBreaches>(NO_BREACHES);
    const boundsWarnings = breaches.warnings;
    const warnings = useMemo(() => boundsWarnings.map(({ kind, issue, text }) => ({
        text,
        go: () => {
            askField(kind, issue.entry, issue.field);
            selectEvents([printEventRef({ kind, key: issue.entry })]);
        },
    })), [boundsWarnings, askField, selectEvents]);
    // The history item's props, made again only as the history moves — its version moves with every change of it or
    // of its sessions — or as its words, actions and warnings do, never as a window lands: the frame's toolbar is handed
    // the same history item, and draws and measures nothing again for it (#1398, CL9).
    const historyProps = useMemo(
        () => (edits ? { session: history, words, editing: false, onAction: onHistory, onIssue, conflictItem, conflictValue, where: historyWhere, locked, warnings } : undefined),
        // eslint-disable-next-line react-hooks/exhaustive-deps -- the history is mutable: its version says it moved
        [edits, history, historyVersion, words, onHistory, onIssue, conflictItem, conflictValue, historyWhere, locked, warnings]);

    // ── The treegrid (#819) ───────────────────────────────────────────────
    // Every item's place in the grid — the pinned rows first, a run not read
    // taking a place for each of its rows (#1398, CL12) — published to the
    // rows, which write it onto themselves: a collapse or a landing at the
    // head renumbers every row below it without rendering one
    // (`root/grid.ts`). The count is the total once a paged source has
    // counted itself.
    const gridRef = useRef<HTMLElement | null>(null);
    // Where VirtualRows scrolls the canvas vertically, when it watches one (#856).
    const viewportRef = useRef<RowsViewport | null>(null);
    const onViewport = useCallback((vp: RowsViewport | null) => { viewportRef.current = vp; }, []);
    // Resolve the outermost root group/row currently first in view before bulk Collapse all / Expand all (#1817).
    const readFoldAnchorRef = useRef<() => PlanFoldAnchor | undefined>(() => undefined);
    readFoldAnchorRef.current = () => {
        if (narrow || body.items.length === 0) return undefined;
        let rawOffset: number;
        let viewHeight: number;
        if (frameFills) {
            const el = scrollElRef.current;
            if (el === null) return undefined;
            rawOffset = el.scrollTop;
            viewHeight = Math.max(0, el.clientHeight - (headerRef.current?.offsetHeight ?? 0));
        } else {
            const gridEl = gridRef.current;
            if (gridEl === null) return undefined;
            const scroller = viewportRef.current?.scroller ?? verticalScrollerOf(gridEl);
            rawOffset = offsetIntoRows(scroller, gridEl);
            viewHeight = isWindowTarget(scroller) ? scroller.innerHeight : scroller.clientHeight;
        }
        // Still at (or above) the rows' top: item 0 stays first in view without scrolling any page header away.
        const top: PlanFoldAnchor = { key: undefined, viewPx: viewHeight };
        if (rawOffset <= 0) return top;
        let y = 0;
        let firstIndex = -1;
        for (let i = 0; i < body.items.length; i++) {
            const h = body.heights[i] ?? 0;
            if (y + h > rawOffset) {
                firstIndex = i;
                break;
            }
            y += h;
        }
        if (firstIndex < 0) return undefined;
        let scanY = y;
        let hitRow: PlanRowValue | undefined;
        const limitY = viewHeight > 0 ? rawOffset + viewHeight : Infinity;
        for (let i = firstIndex; i < body.items.length && scanY < limitY; i++) {
            const item = body.items[i];
            if (item?.kind === "row") {
                hitRow = item.row.row;
                break;
            }
            scanY += body.heights[i] ?? 0;
        }
        if (hitRow === undefined) return undefined;
        let root = hitRow;
        let steps = 0;
        while (root.parent.type === "some" && steps < index.byKey.size) {
            const parent = index.byKey.get(root.parent.value);
            if (parent === undefined) break;
            root = parent;
            steps += 1;
        }
        return { key: root.key, viewPx: viewHeight };
    };
    useLayoutEffect(() => {
        controller.setFoldAnchorReader(() => readFoldAnchorRef.current());
        return () => controller.setFoldAnchorReader(undefined);
    }, [controller]);
    // Unbounded inline canvases below VIRTUALIZE_UNBOUNDED_AT render every row in flow without a virtualizer, so
    // VirtualRows ignores `scrollToIndex`; serve start-aligned navigation targets (bulk Collapse/Expand all, #1817)
    // against the scrolling ancestor directly before paint.
    const unvirtualizedNavSeq = useRef<number | undefined>(undefined);
    useLayoutEffect(() => {
        const unvirtualized = !narrow && !frameFills && !paged && body.items.length < VIRTUALIZE_UNBOUNDED_AT;
        if (!unvirtualized || scroll.owner !== "nav" || target.align !== "start") return;
        if (target.toIndex === undefined || target.nonce === undefined || unvirtualizedNavSeq.current === target.nonce) return;
        const gridEl = gridRef.current;
        if (gridEl === null) return;
        unvirtualizedNavSeq.current = target.nonce;
        let offset = 0;
        for (let i = 0; i < target.toIndex && i < body.heights.length; i++) offset += body.heights[i] ?? 0;
        const scroller = viewportRef.current?.scroller ?? verticalScrollerOf(gridEl);
        const now = isWindowTarget(scroller) ? scroller.scrollY : scroller.scrollTop;
        const top = Math.max(0, now - offsetIntoRows(scroller, gridEl) + offset);
        if (Math.abs(top - now) >= 1) scroller.scrollTo({ top });
    }, [narrow, frameFills, paged, body.items.length, body.heights, scroll.owner, target.align, target.toIndex, target.nonce]);
    const [positions] = useState(createRowPositions);
    // A row leaving the grid with the focus in it hands it over as it goes, its element still on the page (`leave`,
    // `root/grid.ts`, #1398, CL10): the canvas's surface keeps it — never the page's body, not for a moment — and a row a
    // landing took off owes it to the first row the view shows, as a dropped focus does (`keepFocus`, below). The grid's
    // items are this render's (`navItemsNow`), the commit that takes the row off having drawn them.
    const navItemsNow = useRef<readonly PlanNavItem[]>([]);
    const leave = useCallback((key: string) => {
        const bodyEl = focusBodyRef.current;
        if (bodyEl === null || !bodyEl.isConnected) return;
        bodyEl.focus({ preventScroll: true });
        if (owedFocus.current !== null || navIntent.current !== null) return;
        if (!navItemsNow.current.some((it) => it.key === key)) owedFocus.current = { band: undefined, waits: [] };
    }, []);
    const gridCtx = useMemo<PlanGridContextValue>(() => ({ positions, gridRef, leave }), [positions, leave]);
    const counted = !paged || (tree !== undefined ? tree.rootTotal !== undefined : paging.total !== undefined);
    const places = useMemo(
        () => gridPlaces(pinned.map((v) => rowItemKey(v.row.key)), body.items, counted),
        [pinned, body.items, counted]);
    useLayoutEffect(() => { positions.set(places.places); }, [positions, places]);
    const uid = useId();
    const pinnedId = `${uid}-pinned`;
    // The grid's items as the keyboard walks them.
    const pinnedHeights = useMemo(
        () => pinned.map((v) => rowHeight(v, dense, chartsExpanded, heightCtx, derived)),
        [pinned, dense, chartsExpanded, heightCtx, derived]);
    const treeHasChildren = tree?.hasChildren;
    const navItems = useMemo(() => planNavItems({
        pinned, pinnedHeights, items: body.items, heights: body.heights, index, chartsExpanded, focusCtx,
        hasChildren: treeHasChildren,
    }), [pinned, pinnedHeights, body.items, body.heights, index, chartsExpanded, focusCtx, treeHasChildren]);
    navItemsNow.current = navItems;
    // What the grid knows of its source's ends — a pending band move waits
    // while a window is in flight, and Home / End until the first block's
    // first element / the last block's last element is resident (#823).
    const navEdges = useMemo<PlanNavEdges>(() => {
        if (tree !== undefined) {
            const first = body.items[0];
            const last = body.items[body.items.length - 1];
            return {
                loading: tree.loading,
                atStart: first === undefined || first.kind !== "band",
                atEnd: last === undefined || last.kind !== "band",
            };
        }
        const pagedBlocks = paging.blocks.filter((b) => !b.fixed);
        const first = pagedBlocks[0];
        const last = pagedBlocks[pagedBlocks.length - 1];
        return {
            loading: paging.loading,
            atStart: !paged || first === undefined || (first.head === undefined && first.resident?.from === 0),
            atEnd: !paged || last === undefined || (last.tail === undefined && last.resident !== undefined
                && paging.total !== undefined && last.resident.to >= paging.total),
        };
    }, [tree, body.items, paged, paging.loading, paging.blocks, paging.total]);
    const scrollToTreeEdge = useCallback((edge: "first" | "last") => {
        const scroller = scrollElRef.current;
        if (frameFills && scroller !== null) {
            scroller.scrollTo({ top: edge === "first" ? 0 : scroller.scrollHeight });
        } else if (typeof window !== "undefined") {
            window.scrollTo({ top: edge === "first" ? 0 : document.documentElement.scrollHeight });
        }
    }, [frameFills]);
    // A keyboard move past the rows read waits on the item it set out from — never on the run (#1398, CL10) — for the
    // rows, then goes on to the row it was headed for (`resolveNavIntent`); rows landed short of a page on ask for the
    // window past them, and the page waits for it. A new result (#1344, #1354) takes a move set out among the rows it
    // replaces with them — a step's or a page's, Home's or End's — and a focus owed to them: left, they would land in its
    // rows as they draw. It goes as the last result's rows stand in for the new one, and at the latest as the new one's
    // rows are drawn — the narrowing or the source the rows belong to moved on — for its first window can land before
    // the stand-in is ever drawn. So does a far key's standing view that ends without its window — a new count.
    const pagingReplacing = paging.replacing;
    const pagingStanding = paging.standing;
    const stoodIn = useRef(false);
    const resultDrawn = useRef<{ source: string; narrowing: string | undefined } | undefined>(undefined);
    // The keys pressed while a move waited go on from where it lands (`goOn`, below): this render's.
    const goOnRef = useRef<(from: string, keys: readonly PlanWaitKey[]) => void>(() => undefined);
    useEffect(() => {
        const standingEnded = stoodIn.current && !pagingStanding;
        stoodIn.current = pagingStanding;
        // The result the rows drawn belong to: their source, and the narrowing a live source names — the first it names
        // is no new one.
        const was = resultDrawn.current;
        resultDrawn.current = { source: sourceId, narrowing: pagingNarrowing };
        const anew = was !== undefined && (!stringEqual(was.source, sourceId)
            || (was.narrowing !== undefined && (pagingNarrowing === undefined || !stringEqual(was.narrowing, pagingNarrowing))));
        if (pagingReplacing || anew) {
            navIntent.current = null;
            owedFocus.current = null;
        }
        const pending = navIntent.current;
        if (pending !== null) {
            // Moved on meanwhile: the move is theirs now.
            if (controller.getSnapshot().nav.active !== pending.holder) {
                navIntent.current = null;
            } else {
                const r = resolveNavIntent(navItems, pending.intent, navEdges);
                if (r.t !== "pending") {
                    navIntent.current = null;
                    if (r.t === "resolved") {
                        controller.focusItem(r.key, "auto");
                        // The keys pressed while it waited go on from there, in turn.
                        goOnRef.current(r.key, pending.then);
                    }
                    return;
                }
                if (tree !== undefined && (pending.intent.t === "first" || pending.intent.t === "last")) {
                    scrollToTreeEdge(pending.intent.t);
                } else if (standingEnded && (pending.intent.t === "first" || pending.intent.t === "last")) {
                    navIntent.current = null;
                } else if (r.ask !== undefined) {
                    controller.reportViewport(r.ask, false);
                }
            }
        }
        const snap = controller.getSnapshot();
        // A keyboard move whose item the grid no longer holds — a grain change
        // folded the row away — is dropped (left standing, it would take
        // focus if the item ever came back), and the grid takes focus
        // instead, handing it on to a row. A host data change that takes a
        // row away asks for no move, and moves nothing.
        const req = snap.nav.request;
        if (req !== null && !navItems.some((it) => it.key === req.key)) {
            controller.focusDone(req.seq);
            if (!narrow) gridRef.current?.focus();
        }
    }, [navItems, navEdges, controller, narrow, pagingReplacing, pagingStanding, pagingNarrowing, sourceId, tree, scrollToTreeEdge]);

    // ── The grid's keys (#819, `root/keyboard.ts`) ────────────────────────
    // How far a page moves: the frame's viewport less its pinned header, or
    // the window's on an unbounded canvas.
    const pageHeight = (): number => {
        const el = scrollElRef.current;
        if (frameFills && el !== null) return Math.max(0, el.clientHeight - (headerRef.current?.offsetHeight ?? 0));
        return typeof window !== "undefined" ? window.innerHeight : 0;
    };
    const runMove = (move: PlanNavMove, from: string) => {
        switch (move.t) {
            case "focus":
                controller.focusItem(move.key, move.align);
                break;
            case "fetch":
                // Fetch, then move (#1398, CL10): the window beside the run asked for now — whatever the scroll reports
                // after — the focus waiting on the item it set out from, and the view where it is, until the intent finds
                // the row it was headed for.
                owedFocus.current = null;
                navIntent.current = { holder: from, intent: move.intent, then: [] };
                if (tree !== undefined) {
                    const bodyIdx = body.items.findIndex((it) => bodyItemKey(it) === from);
                    const dir = move.intent.t === "step" || move.intent.t === "page" ? move.intent.dir : 1;
                    const bandIdx = bodyIdx >= 0 ? bodyIdx + dir : -1;
                    const scroller = scrollElRef.current;
                    if (bandIdx >= 0 && bandIdx < body.heights.length && frameFills && scroller !== null) {
                        let offset = 0;
                        for (let i = 0; i < bandIdx; i++) offset += body.heights[i] ?? 0;
                        scroller.scrollTo({ top: Math.max(0, offset - Math.floor(scroller.clientHeight / 3)) });
                    }
                } else {
                    controller.reportViewport(move.demand, false);
                }
                break;
            case "edge":
                // Home / End past a run: the source's first or last window read where it is — the rows shown standing
                // in where they are, retained, the focus on the item it set out from — then the focus lands on its first
                // or last row as that window's rows replace them. The focus moving on meanwhile puts the rows back.
                owedFocus.current = null;
                navIntent.current = { holder: from, intent: { t: move.edge, from }, then: [] };
                if (tree !== undefined) scrollToTreeEdge(move.edge);
                else controller.jumpToEdge(move.edge, from);
                break;
            case "wait": {
                // A key on a run holding the focus waits for the run's rows in view, after any pressed before it, and goes
                // on from the first of them.
                const run = body.items.find((it) => it.kind === "band" && bodyItemKey(it) === from);
                if (run?.kind === "band") owedFocus.current = { band: owedFocus.current?.band ?? run.band, waits: [...(owedFocus.current?.waits ?? []), move.key] };
                break;
            }
            case "event":
                controller.dispatch(move.event);
                // Focus stays on (or lands on) its item: the event may have
                // re-rendered it as another element — a strip becoming a row.
                controller.focusItem(move.focus);
                break;
            case "none":
                break;
        }
    };
    /**
     * The keys pressed while a move waited, each in turn from the item it landed on (#1398, CL10): over rows read each
     * moves as it would have, and the first that goes past them fetches — the rest waiting on it as it waits, on the item
     * the keys had reached. The focus ends where they leave it.
     */
    const goOn = (from: string, keys: readonly PlanWaitKey[]): void => {
        let at = from;
        for (let i = 0; i < keys.length; i++) {
            const move = planNavKey(navItems, at, keys[i]!, pageHeight());
            if (move?.t === "focus") {
                at = move.key;
                continue;
            }
            if (move?.t !== "fetch") continue;
            if (at !== from) controller.focusItem(at, "auto");
            owedFocus.current = null;
            navIntent.current = { holder: at, intent: move.intent, then: keys.slice(i + 1) };
            controller.reportViewport(move.demand, false);
            return;
        }
        if (at !== from) controller.focusItem(at, "auto");
    };
    goOnRef.current = goOn;
    // What the view shows takes a focus a landing owes it (`owedFocus`), reported at rest — never while a keyboard move
    // waits, whose intent takes the focus on. A run owed it keeps it while its rows in view are on their way; once they
    // land — or the view leaves it — the first of them in view takes it, else the first row in view, and the keys pressed
    // on the run go on from there in turn. A focus the viewer moved on meanwhile is owed nothing.
    useLayoutEffect(() => {
        takeOwed.current = (shown) => {
            const owed = owedFocus.current;
            const bodyEl = focusBodyRef.current;
            if (owed === null || bodyEl === null || narrow || navIntent.current !== null) return;
            const at = document.activeElement;
            const runKey = owed.band === undefined ? undefined : bodyItemKey({ kind: "band", band: owed.band });
            const holding = at === bodyEl
                || (runKey !== undefined && at instanceof HTMLElement && bodyEl.contains(at) && at.getAttribute("data-plan-item") === runKey);
            if (!holding) {
                owedFocus.current = null;
                return;
            }
            const band = owed.band;
            if (band !== undefined) {
                const same = (it: PlanBodyItem) => it.kind === "band" && it.band.block === band.block && it.band.at === band.at;
                const now = body.items.find(same);
                if (now?.kind === "band" && now.band.from === band.from && now.band.to === band.to && shown.some(same)) return;
            }
            const rows = shown.filter((it) => it.kind === "row");
            // The run's own rows: rows of its block, from a window its elements covered.
            const ofRun = band === undefined ? [] : rows.filter((it) => {
                const o = it.kind === "row" ? paging.origin.get(it.row.row.key) : undefined;
                return o !== undefined && o.block === band.block && o.w * paging.windowEntries <= band.to && (o.w + 1) * paging.windowEntries - 1 >= band.from;
            });
            const candidates = ofRun.length > 0 ? ofRun : rows;
            // Nothing read in view yet: still owed.
            if (candidates.length === 0) return;
            const elementOf = (key: string) => Array.from(bodyEl.querySelectorAll<HTMLElement>("[data-plan-item]")).find((e) => e.getAttribute("data-plan-item") === key);
            // The first of them the view shows whole, below the pinned header — the first in view a scroll left part-hidden
            // is no row to put the ring on — else the first.
            const viewTop = Math.max(scrollElRef.current?.getBoundingClientRect().top ?? 0, headerRef.current?.getBoundingClientRect().bottom ?? 0, 0);
            const target = candidates.find((it) => (elementOf(bodyItemKey(it))?.getBoundingClientRect().top ?? -Infinity) >= viewTop - 1) ?? candidates[0]!;
            owedFocus.current = null;
            const key = bodyItemKey(target);
            const el = elementOf(key);
            if (el !== undefined) el.focus({ preventScroll: true });
            else controller.focusItem(key);
            // The keys pressed on the run go on from its row in turn: the first a page's from there, or a step's the
            // hand-off itself.
            const [first, ...after] = owed.waits;
            goOn(key, first === "PageDown" || first === "PageUp" ? owed.waits : after);
        };
    });
    // A focused item a render takes off the canvas — a run its rows replace, a row a run evicts — would drop the focus to
    // the page's body: once the render is done, the canvas's surface keeps it (no ring: it is the keyboard's surface, not
    // a stop), and a row a landing took off owes it to the first row the view shows. A focus the viewer moved elsewhere
    // — another element, or nowhere, its element still on the page — is theirs. Whether the focus is in the canvas is
    // what the canvas last heard (`focusIn`): a page that says a removed element lost it says so as it goes, before the
    // render is done; one that says nothing leaves the render to find the focus gone.
    const focusIn = useRef(false);
    const keepFocus = useRef<(dropped: string | undefined) => void>(() => undefined);
    useLayoutEffect(() => {
        const keep = (dropped: string | undefined) => {
            const bodyEl = focusBodyRef.current;
            const at = document.activeElement;
            if (bodyEl === null || !bodyEl.isConnected || (at !== null && at !== document.body)) return;
            bodyEl.focus({ preventScroll: true });
            if (owedFocus.current !== null || navIntent.current !== null) return;
            if (dropped !== undefined && !navItems.some((it) => it.key === dropped)) owedFocus.current = { band: undefined, waits: [] };
        };
        keepFocus.current = keep;
        const at = document.activeElement;
        if (focusIn.current && (at === null || at === document.body)) keep(controller.getSnapshot().nav.active ?? undefined);
    });
    useEffect(() => {
        const bodyEl = focusBodyRef.current;
        if (bodyEl === null) return undefined;
        const lost = () => document.activeElement === null || document.activeElement === document.body;
        const onOut = (event: globalThis.FocusEvent): void => {
            const from = event.target;
            const next = event.relatedTarget;
            if (next instanceof Node && bodyEl.contains(next)) return;
            if (next !== null) {
                focusIn.current = false;
                return;
            }
            const dropped = from instanceof HTMLElement && from !== bodyEl ? gridItemOf(from, bodyEl)?.getAttribute("data-plan-item") ?? undefined : undefined;
            queueMicrotask(() => {
                if (from instanceof HTMLElement && from !== bodyEl && !from.isConnected) keepFocus.current(dropped);
                else if (lost()) focusIn.current = false;
            });
        };
        bodyEl.addEventListener("focusout", onOut);
        return () => bodyEl.removeEventListener("focusout", onOut);
    }, [hasBody]);

    // ── The plot's width (#1740) ──────────────────────────────────────────
    // What the window's period is weighed on — the rows' width less the gutter's and the rail's — told to the window's
    // hold as the canvas is laid out and as it changes, before the frame paints. Never held in state: a width that moves
    // no period draws nothing again. The narrow list's cards share a width of their own, which the list tells itself
    // (`onPlot`): a body under its threshold is left to it, so a phone's first lay-out is never the wide canvas's.
    useLayoutEffect(() => {
        const bodyEl = focusBodyRef.current;
        const el = frameFills ? scrollElRef.current : bodyEl;
        if (bodyEl === null || el === null || narrow) return undefined;
        const tell = () => {
            if (bodyEl.clientWidth >= PLAN_NARROW_BELOW) windowHold.layOut(el.clientWidth - gutterW - railPx);
        };
        tell();
        if (typeof ResizeObserver === "undefined") return undefined;
        const observer = new ResizeObserver(tell);
        observer.observe(el);
        return () => observer.disconnect();
    }, [windowHold, frameFills, gutterW, railPx, narrow, hasBody]);

    // ── Moves (#825) ──────────────────────────────────────────────────────
    // What the rows and elements move with: the store, the drag surface — none
    // in the narrow layout, a review tool — and the words a keyboard reader is
    // told how to move one with.
    const helpId = `${uid}-move-help`;
    const moveSurface = !narrow ? rowDrop?.surface : undefined;
    // Whether a card from the library panel's own tabs has a row to land on
    // (#1259): the canvas takes cards, and a row on it makes an item of one,
    // as `BodyRow` registers its cell. The panel's cards drag only then — never
    // in the narrow layout, which draws no row to drop on.
    const takesCards = useMemo(
        () => !narrow && rowDrop?.cards === true && index.rows.some((row) => row.edits.drop
            && DROPPABLE_KINDS.has(row.kind.type) && !derived.diagnostics.has(row.key)),
        [narrow, rowDrop, index, derived]);
    // Whether the event kinds' cards have a row to land on (#1196): an event
    // kind's row the canvas draws, outside the narrow layout. The Events and
    // Backlog tabs' cards drag only then.
    const takesEvents = useMemo(
        () => !narrow && rowDrop?.events !== undefined && index.rows.some((row) => DROPPABLE_KINDS.has(row.kind.type)
            && !derived.diagnostics.has(row.key) && rowDrop.events!.target(row) !== undefined),
        [narrow, rowDrop, index, derived]);
    // The event kinds with an event drawn on the canvas (#1196): an author's
    // card whose patch lands on one of them drags while one is there.
    const patchKinds = useMemo(
        () => (narrow || rowDrop?.events === undefined ? NO_KINDS_DRAWN : drawnKinds(index.rows, rowDrop.events)),
        [narrow, rowDrop, index]);
    // Typing a number into a table cell (#1436, #1438): the canvas's one input, while `data`'s rows take a gesture — in
    // a popover anchored to its cell below 480px of main — each typed number one step of the session's history.
    const { typeValue: draftValue } = editing;
    const typing = useMemo<PlanTyping | undefined>(() => (rowDrop?.data === true
        ? {
            store: typingStore,
            popover: narrow,
            zooms,
            type: (typed) => draftValue(typed, typed.value === undefined
                ? words.m.clearedStep({ row: labelOf(typed.rowKey), bucket: typed.bucket })
                : words.m.typedStep({ row: labelOf(typed.rowKey), bucket: typed.bucket, value: typed.text })),
        }
        : undefined), [rowDrop, typingStore, narrow, zooms, draftValue, words, labelOf]);
    // The input closes once the rows take no typing: a Save under way, a run of the optimiser out.
    useEffect(() => { if (typing === undefined) typingStore.close(); }, [typing, typingStore]);
    // What a row's elements and cells ask of its lock (east-workspace#2063): none of a row whose series edits nothing.
    const rowLock = useMemo(() => (entryLock === undefined ? undefined : (row: PlanRowValue): string | undefined => (rowEdits(row) ? entryLock.of(row.id) : undefined)), [entryLock]);
    // Where a row's entry, and an event, came from, where a load wrote it (east-workspace#2079): what each is tagged with.
    // An event's is read once, until a redeploy moves the sources loads write.
    const rowOrigin = useCallback((row: PlanRowValue): RowOrigin | undefined => entryOrigin(row.id), [entryOrigin]);
    const eventLocks = useRecordLocks(useMemo(() => kinds.map((kind) => kind.editing.sourceId), [kinds]));
    const { origin: eventOriginOf } = eventEditing;
    const eventOrigins = useMemo(() => {
        const read = new Map<string, RowOrigin | undefined>();
        return {
            version: eventLocks,
            of: (key: string): RowOrigin | undefined => {
                if (!read.has(key)) {
                    const ref = parseEventRef(key);
                    read.set(key, ref.success ? eventOriginOf(ref.value.kind, ref.value.key) : undefined);
                }
                return read.get(key);
            },
        };
    }, [eventOriginOf, eventLocks]);
    const editCtx = useMemo<PlanEditContextValue | null>(() => (scale !== undefined
        ? {
            store: editStore, surface: moveSurface, helpId, styles, words, scale,
            dataMoves: rowDrop?.data === true, rowLock, rowOrigin, eventOrigin: eventOrigins.of, eventMove: rowDrop?.events?.rowMove, typing,
            connecting: rowDrop?.events?.connecting === true ? connecting?.kind.name : undefined,
        }
        : null), [editStore, moveSurface, helpId, styles, words, scale, rowDrop, rowLock, rowOrigin, eventOrigins, typing, connecting]);
    /** Focus an element where it is now — else its row. */
    const focusElement = useCallback((rowKey: string, key: string) => {
        const bodyEl = focusBodyRef.current;
        if (bodyEl === null) return;
        const rowEl = Array.from(bodyEl.querySelectorAll<HTMLElement>("[data-plan-row]"))
            .find((el) => el.getAttribute("data-plan-row") === rowKey);
        const el = rowEl === undefined ? undefined : Array.from(rowEl.querySelectorAll<HTMLElement>(PLAN_ELEMENT_SELECTOR))
            .find((e) => e.hasAttribute("tabindex")
                && ["data-run", "data-chip", "data-event", "data-mark"].some((a) => e.getAttribute(a) === key));
        if (el !== undefined) el.focus({ preventScroll: true });
        else controller.focusItem(rowItemKey(rowKey), "auto");
    }, [controller]);
    // The keyboard's move: Space on an element picks it up (`edit/use-carry.ts`).
    // An event kind's element is carried onto the rows of the series its kind
    // lands on, and judged by the event kinds (#1196, #1541).
    const carry = usePlanCarry({
        store: editStore, scale, words, surface: moveSurface, veto: rowDrop?.canDrop, rows: visible,
        takes: (row, movable) => DROPPABLE_KINDS.has(row.kind.type) && !derived.diagnostics.has(row.key) && (eventDrag?.isEvent(movable) === true
            ? eventDrag.drawsKind(row, movable)
            : row.edits.move.type === "some" && row.edits.move.value.items === movable.items),
        judge: (movable, to) => {
            if (eventDrag === undefined || !eventDrag.isEvent(movable)) return undefined;
            const row = index.byKey.get(to.rowKey);
            const verdict = row !== undefined ? eventDrag.element(row, movable, to) : undefined;
            return { allowed: verdict?.allowed === true, reason: verdict?.allowed === false ? verdict.caption : undefined };
        },
        // An event kind's row by the resource it stands for: a way of drawing after its first is labelled with its kinds.
        labelOf: (key) => {
            const row = index.byKey.get(key);
            return (row !== undefined ? eventDrag?.where(row) : undefined) ?? labelOf(key);
        },
        move: (request) => (eventDrag !== undefined && request.element !== undefined && eventDrag.isEvent(request.element)
            ? eventDrag.moveElement(request)
            : draftMove(request)),
        reveal: (key) => controller.focusItem(rowItemKey(key), "auto"),
        focus: focusElement,
    });
    // A keyboard drop is drawn with its draft — focus the element there.
    useLayoutEffect(() => {
        const at = editStore.takeFocus();
        if (at !== null) focusElement(at.rowKey, at.key);
    });

    // ── What the frame's parts read ──────────────────────────────────────
    // The events a kind's drafts changed (#1196), by their elements' keys: each
    // element of one wears the drafted look. The same set while the drafts hold.
    const eventDrafts = eventEditing.drafts;
    const drafted = useMemo(() => {
        const out = new Set<string>();
        for (const [kind, byId] of eventDrafts) for (const id of byId.keys()) out.add(printEventRef({ kind, key: id }));
        return out;
    }, [eventDrafts]);
    // The events holding a conflict not yet chosen, by their elements' keys: each element of one wears the warn ring.
    // Read again as the history moves (its version), which every choice and every carry-over moves.
    const eventSessions = eventEditing.sessions;
    const conflicted = useMemo(() => {
        const out = new Set<string>();
        for (const held of eventSessions) for (const id of held.session.conflicts.keys()) out.add(printEventRef({ kind: held.kind, key: id }));
        return out;
        // eslint-disable-next-line react-hooks/exhaustive-deps -- the sessions are mutable: the history's version says they moved
    }, [eventSessions, historyVersion]);
    // The table cells holding a conflict of `data`'s not yet chosen (#1438): each conflict at an instant of the row its path
    // leads to — a crew's week — by the row's key; the cell holding the instant wears the warn ring.
    const dataSession = editing.session;
    const conflictCells = useMemo(() => {
        const out = new Map<string, Date[]>();
        for (const [id, entry] of dataSession.conflicts) {
            for (const point of entry.points) {
                const place = conflictPlaceOf(index.rows, id, point.at);
                const row = place?.rows[place.rows.length - 1];
                if (row === undefined || place?.at === undefined) continue;
                const held = out.get(row.key);
                if (held === undefined) out.set(row.key, [place.at]);
                else held.push(place.at);
            }
        }
        return out;
        // eslint-disable-next-line react-hooks/exhaustive-deps -- the session is mutable: the history's version says it moved
    }, [dataSession, index, historyVersion]);
    // The canvas's contexts and its declared density wrap everything the
    // frame draws — main, and the toolbar's items, the banners and the
    // footer — so each speaks as the canvas does.
    const densityTag = style !== undefined ? getSomeorUndefined(style.density)?.type : undefined;
    // The reader takes the root's own links, their event ends as the author named them: the canvas's are named where
    // the events draw, which is what the reader's cells decide (#1039).
    const treePagedCells = useMemo(
        () => (tree === undefined ? undefined : { rows: tree.rows, narrowing: tree.narrowing }),
        [tree]);
    const eventsReader = events !== undefined
        ? (
            <PlanEventsReader events={events} scale={scale} hidden={hidden} drafts={eventEditing.drafts}
                kinds={kinds} rows={kept.data.rows.type === "inline" ? kept.data.rows : kept.value.rows} windowEntries={pagingWindowEntries} parts={eventParts}
                links={linked.data.links} spans={cellSpans} opening={openingSpan} editing={eventEditing} placings={placings} onLead={setLead}
                treePaged={treePagedCells} />
        )
        : null;
    // The group rows' counts of the events beneath them (#1716): over rows read a page at a time, read by a component of
    // their own as the scroll rests — nothing the rows draw waits on it, and it asks nothing while the windows the view
    // waits for, the events' cells or the events of the period the columns have just taken are on their way, nor until
    // the frame's loading line has cleared — which hands each row its own. Events whose read failed are on their way no
    // longer: the footer says so, with Retry.
    const lineWaits = transport?.loading !== undefined && transport.loading.kind !== "failed";
    const bandsReader = events?.paged === true
        ? <PlanBandCountsReader kinds={kinds} landings={landings} parts={eventParts} scale={scale} range={eventRange}
            hidden={hidden ?? NONE_HIDDEN} bands={bandSpans} counts={bandCounts}
            waiting={waits || cellsReading || (lead.error === undefined && lead.period !== scale?.resolution)} loading={lineWaits} />
        : null;
    // The rows' nested series (#1438), read by a component of its own around the rows laid out — or, while the Plan is
    // narrow, the rows its cards draw, which follow none of the desktop's folds, all of them in view.
    const nestedSeam = data.nested.type === "some" ? data.nested.value : undefined;
    const laidOut = useMemo(() => visible.map((v) => v.row), [visible]);
    useEffect(() => {
        if (narrow && narrowShown.length > 0) {
            nestedViews.set(nestedViewShown(narrowShown, []));
        }
    }, [narrow, narrowShown, nestedViews]);
    // The narrow list has no VirtualRows (`onRangeChange`), so it reports the cards it draws to the cell span store here
    // (#1813): opening a hall from the Groups tab immediately asks the cell reader for that hall's resources, and viewing
    // group cards alone reports a span of no row so no resource's events are fetched off-tab.
    useLayoutEffect(() => {
        if (!narrow || !paged) return;
        const inView: { key: string; path: readonly string[]; slot?: string | undefined }[] = [];
        for (const row of narrowShown) {
            if (row.id.type !== "entry") continue;
            const hit = readLandingOf(row, landings, (key) => index.byKey.get(key));
            inView.push({ key: row.key, path: hit?.path ?? [], ...(hit !== undefined && { slot: hit.slot }) });
        }
        cellSpans.set(shownCellSpan(inView, false, cellSpans.get(), pagingOrigin, pagingNarrowing));
    }, [narrow, paged, narrowShown, landings, index, cellSpans, pagingOrigin, pagingNarrowing]);
    const nestedReader = nestedSeam !== undefined
        ? <PlanNestedReader seam={nestedSeam} visible={narrow ? narrowShown : laidOut} index={index} scale={scale} views={nestedViews}
            session={editing.enabled ? editing.session as never : undefined} onLead={setNestedLead} onWaiting={setNestedWaiting}
            onFailure={setNestedFailure} onSpan={takeNestedSpan} recordKeyOf={tree?.recordKeyOf}
            isExpandedGroup={treeSeam !== undefined ? isExpandedTreeGroup : undefined} />
        : null;
    // Where the columns' period shows nothing of what a reader holds in view — an event kind's events past the cap, the
    // items of the rows' own collections — the canvas takes the finest coarser period that shows it, itself, and says
    // nothing (#1799, `root/fallback.ts`). What no period the axis offers shows is left for the frame's one line.
    const over = usePlanFallback(scale, offered, lead, nestedSeam !== undefined ? nestedLead : undefined, windowHold);
    const boundsReader =kinds.length > 0 && eventRange !== undefined
        ? <PlanBoundsReader kinds={kinds} editing={eventEditing} range={eventRange} cells={cellsRead} hidden={hidden ?? NONE_HIDDEN} onBreaches={setBreaches} />
        : null;
    // The time the canvas knows (#1740), read by a component of its own as its sources' dates land: a period pressed and
    // a pan are bounded by it whatever the toolbar mounts — the date navigator and the horizon read it only where a rail
    // offers them.
    const knownTimeReader = windowParts.length > 0 ? <PlanKnownTimeReader read={knownTime} /> : null;
    // The canvas's laid-out plot width, measured once on the ruler track (#1806):
    // rows subscribe directly so scrolling mounts pay zero per-row layout reads.
    const [plotWidth] = useState(createPlanPlotWidth);
    const provide = (children: ReactNode): ReactNode => {
        const provided = (
            <PlanWordsContext.Provider value={words}>
            <PlanControllerContext.Provider value={controller}>
            <PlanGeometryContext.Provider value={geometry}>
            <PlanPlotWidthContext.Provider value={plotWidth}>
            <PlanScaleContext.Provider value={scale ?? null}>
            <PlanDispatchContext.Provider value={controller.dispatch}>
            <PlanCursorContext.Provider value={cursor}>
            <PlanResolversContext.Provider value={resolvers}>
            <PlanSelectableContext.Provider value={selectable}>
            <PlanDraftedContext.Provider value={drafted}><PlanConflictedContext.Provider value={conflicted}><PlanBoundedContext.Provider value={breaches.bounded}><PlanConflictCellsContext.Provider value={conflictCells}>
            <PlanOptimisedContext.Provider value={optimisedMarks}>
            <PlanGridContext.Provider value={gridCtx}>
            <PlanEditContext.Provider value={editCtx}>
            <FieldAskProvider value={fieldAsks}>
            <PlanBandCountsContext.Provider value={bandCounts}>
            <PlanBarStageContext.Provider value={barStage}>
            <PlanColumnsContext.Provider value={columns}>
                {children}
            </PlanColumnsContext.Provider>
            </PlanBarStageContext.Provider>
            </PlanBandCountsContext.Provider>
            </FieldAskProvider>
            </PlanEditContext.Provider>
            </PlanGridContext.Provider>
            </PlanOptimisedContext.Provider>
            </PlanConflictCellsContext.Provider></PlanBoundedContext.Provider></PlanConflictedContext.Provider></PlanDraftedContext.Provider>
            </PlanSelectableContext.Provider>
            </PlanResolversContext.Provider>
            </PlanCursorContext.Provider>
            </PlanDispatchContext.Provider>
            </PlanScaleContext.Provider>
            </PlanPlotWidthContext.Provider>
            </PlanGeometryContext.Provider>
            </PlanControllerContext.Provider>
            </PlanWordsContext.Provider>
        );
        return (
            <>
                {eventsReader}
                {bandsReader}
                {nestedReader}
                {boundsReader}
                {knownTimeReader}
                {densityTag !== undefined ? <DensityProvider value={densityTag}>{provided}</DensityProvider> : provided}
            </>
        );
    };
    // What the loading line and a failed run name the rows by: what the rail counts them in (#1398) — the `rows` source's.
    const rowsSource = slices?.slice.parts.find((part) => stringEqual(part.source, ROWS_SOURCE));
    const rowsNoun = rowsSource !== undefined ? recordSliceNoun(rowsSource, nouns, words.locale) : words.m.saveNoticeNoun({ kind: undefined, n: 2 });
    const bound = declaredBound ? { height, maxHeight } : undefined;
    // Each body item's row. The same function while the body, the facts its rows share and what a run says hold: the
    // frame draws a row again only as its index or this function moves, so a canvas drawn again around rows that hold —
    // a read's line moving, the gutter's width kept — draws none of them (east-workspace#1776).
    const renderRow = useCallback((i: number): ReactNode => {
        const item = body.items[i];
        switch (item?.kind) {
            case undefined: return null;
            // A links focus's band (#1680's review): a role's, or the one its other rows fold into.
            case "focus":
                return <PlanFocusBandRow band={item.band} h={body.heights[i] ?? 0} styles={styles}
                    gridTemplate={gridTemplate} dispatch={controller.dispatch} />;
            // A rule it opens for its family's lanes.
            case "lanes":
                return <PlanLaneBandRow band={item.lanes} h={body.heights[i] ?? 0} styles={styles} gridTemplate={gridTemplate} />;
            // A run of rows not drawn yet (#1398, CL2): an unloaded run, or a failed window.
            case "band":
            case "failed":
                return <PlanRunRow band={item.kind === "band" ? item.band : undefined} failure={item.kind === "failed" ? item.failure : undefined}
                    styles={styles} gridTemplate={gridTemplate} pitch={runPitch} noun={rowsNoun} onRetry={retryFailed} />;
            case "row":
                return renderPlanRow(item.row, rowCtx);
        }
    }, [body.items, body.heights, styles, gridTemplate, controller, runPitch, rowsNoun, rowCtx, retryFailed]);

    // A source that cannot be READ no longer replaces the canvas (#811): its
    // windows fail one by one, each as its own band with the reason and a
    // Retry. A missing WINDOW is the one thing no row can be placed without —
    // and it is never the rows' to supply (#822), inline or paged. Without
    // one, main says so, alone in the frame.
    if (scale === undefined) {
        return {
            provide,
            vars: geometryStyle,
            bound,
            main: (
                <Box css={styles.diagnostic} data-plan-empty>
                    {axisKind === "ordinal" ? words.m.noWindowOrdinal() : words.m.noWindow()}
                </Box>
            ),
            chrome: undefined,
        };
    }

    const header = (
        <PlanHeader styles={styles} gridTemplate={gridTemplate} headerRef={headerRef}
            windowParts={windowParts} stated={stated} span={nestedSeam !== undefined ? nestedSpan : undefined} affordances={affordances}
            periodMode={periodMode !== undefined} now={now}
            brushed={brushed}
            // The ruler's gutter caption is the active grain's name (the §1 mock), but where a host says its own.
            rulerCaption={caption ?? words.m.grainName({ grain })} cursorChipRef={cursorChipRef}
            pinned={pinned.map((v) => (
                <Box key={v.row.key} css={styles.header}>{renderPlanRow(v, rowCtx)}</Box>
            ))}
            pinnedId={pinned.length > 0 ? pinnedId : undefined}
            focus={view.focus}
            // The focused row by name — its label, or its key's words while a
            // paged row is not resident (#822: a key is an id's text).
            focusLabel={view.focus !== null
                ? index.byKey.get(view.focus.key)?.gutter.label ?? rowKeyWords(view.focus.key, rowKeyText)
                : undefined}
            linkCounts={linkCounts} />
    );

    // An element's activation from the keyboard does what its click does:
    // the popover, the selection, the author's element callback.
    const activateElement = (el: HTMLElement, additive: boolean) => {
        const ref = refOfElement(el);
        if (ref === undefined) return;
        overlayHandlers.openAt(el);
        // A link belongs to no one row — it selects none. An event's element
        // selects its event, Shift adding it (#1197); any other, its row.
        if (ref.type !== "link") {
            const key = elementKeyOf(ref);
            const row = rowKeyOf(ref.value.row);
            controller.dispatch(key !== undefined && selectable(key)
                ? { t: "element.select", key, row, additive }
                : { t: "row.select", key: row });
        }
        controller.elementClick(ref);
    };
    /**
     * A key that moves through the rows, pressed on the item a step or a page waits on (#1398, CL10) — `true` when it
     * took it: it waits with the move, after the keys pressed before it, and goes on once the move has landed. None is
     * lost.
     */
    const waitsWith = (e: KeyboardEvent<HTMLDivElement>, itemKey: string): boolean => {
        const waiting = navIntent.current;
        if (waiting === null || waiting.holder !== itemKey || (waiting.intent.t !== "step" && waiting.intent.t !== "page")) return false;
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "PageDown" && e.key !== "PageUp") return false;
        e.preventDefault();
        navIntent.current = { ...waiting, then: [...waiting.then, e.key] };
        return true;
    };
    /** A key in the grid — `true` when it was the grid's. */
    const gridKeys = (e: KeyboardEvent<HTMLDivElement>, bodyEl: HTMLElement): boolean => {
        const item = gridItemOf(e.target, bodyEl);
        if (item === null || e.altKey || e.ctrlKey || e.metaKey) return false;
        const itemKey = item.getAttribute("data-plan-item") ?? "";
        if (waitsWith(e, itemKey)) return true;
        if (e.target === item) {
            // The row itself: Tab walks into its widgets; the rest is the map.
            if (e.key === "Tab") {
                if (e.shiftKey) return false;
                const ring = rowWidgets(item, bodyEl);
                if (ring.length === 0) return false;
                e.preventDefault();
                ring[0]!.focus();
                return true;
            }
            const move = planNavKey(navItems, itemKey, e.key, pageHeight());
            if (move === undefined) return false;
            e.preventDefault();
            runMove(move, itemKey);
            return true;
        }
        // A widget of the row: an element or a control.
        const widget = e.target as HTMLElement;
        const isElement = widget.matches(PLAN_ELEMENT_SELECTOR);
        switch (e.key) {
            case "Escape":
                // Back to the row — one rung; the next Escape is the ladder's.
                e.preventDefault();
                item.focus({ preventScroll: true });
                return true;
            case "Tab": {
                const ring = rowWidgets(item, bodyEl);
                const i = ring.indexOf(widget);
                if (e.shiftKey) {
                    e.preventDefault();
                    (i > 0 ? ring[i - 1]! : item).focus();
                    return true;
                }
                // Past the last widget, Tab leaves the canvas as it would.
                if (i < 0 || i >= ring.length - 1) return false;
                e.preventDefault();
                ring[i + 1]!.focus();
                return true;
            }
            case "ArrowLeft": case "ArrowRight": case "Home": case "End": {
                // The row's walk: its elements, and a cell's `+n` chip among them (#1267).
                if (!widget.matches(PLAN_WALK_SELECTOR)) return false;
                const els = plotElements(item, bodyEl);
                const i = els.indexOf(widget);
                if (i < 0) return false;
                const j = e.key === "Home" ? 0 : e.key === "End" ? els.length - 1
                    : Math.max(0, Math.min(els.length - 1, i + (e.key === "ArrowRight" ? 1 : -1)));
                e.preventDefault();
                els[j]!.focus();
                return true;
            }
            case "ArrowUp": case "ArrowDown": {
                // Up and down leave the row's widgets for the next row.
                const move = planNavKey(navItems, itemKey, e.key, pageHeight());
                if (move === undefined) return false;
                e.preventDefault();
                runMove(move, itemKey);
                return true;
            }
            case "Enter": case " ":
                // A button's own key activates it; an element is the canvas's to.
                if (!isElement) return false;
                e.preventDefault();
                // Space picks up an element that moves (#825) — never while the rows are retained (#1398, CL8), nor
                // while a run of the optimiser is out (R2); Enter keeps doing what its click does — Shift adding an
                // event to the selection.
                if (e.key === " " && !retained && !locked && carry.start(widget)) return true;
                activateElement(widget, e.shiftKey);
                return true;
            default:
                return false;
        }
    };

    /**
     * A key on the canvas's surface while it holds a focus a landing owes (`owedFocus`, #1398, CL10) — a run the focus
     * was on taken off before its rows came, or a row a landing took off — `true` when it took it: one that moves through
     * the rows (↑ ↓ PgUp PgDn) waits as one pressed on the run does, for the row the focus is owed to, and goes on from it.
     */
    const surfaceKey = (e: KeyboardEvent<HTMLDivElement>, bodyEl: HTMLElement): boolean => {
        const owed = owedFocus.current;
        if (e.target !== bodyEl || owed === null || narrow || e.altKey || e.ctrlKey || e.metaKey) return false;
        const wait: PlanWaitKey | undefined = e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "PageDown" || e.key === "PageUp"
            ? e.key : undefined;
        if (wait === undefined) return false;
        e.preventDefault();
        owedFocus.current = { band: owed.band, waits: [...owed.waits, wait] };
        return true;
    };

    /** A key the canvas acts on, in the order its rungs take one — `true` when it took it. */
    const canvasKey = (e: KeyboardEvent<HTMLDivElement>, bodyEl: HTMLElement, t: HTMLElement): boolean => {
        // An element carried by the keyboard takes the keys while it lasts (#825).
        if (editStore.carry !== null && carry.keys(e)) return true;
        // The history keys every collection shares (#988): the Plan's one history's (#1194) — none while a run of the
        // optimiser is out (R2), and a run's highlight ends or replays with the action (`onHistory`).
        const historyKey = edits ? historyShortcut(e) : undefined;
        if (historyKey !== undefined) {
            e.preventDefault();
            onHistory(historyKey);
            return true;
        }
        // An open popover is the ladder's top rung.
        if (e.key === "Escape" && overlayHandlers.onKeyDown(e)) return true;
        if (surfaceKey(e, bodyEl)) return true;
        if (gridKeys(e, bodyEl)) return true;
        // Enter on an element outside the grid — a narrow card's.
        if (overlayHandlers.onKeyDown(e)) return true;
        const ev = KEYS[e.key];
        if (ev === undefined) return false;
        e.preventDefault();
        controller.dispatch(ev);
        // A key pressed on a row keeps focus on it: the ladder may re-render
        // it as another element (a strip returning to a row).
        const item = gridItemOf(t, bodyEl);
        if (item !== null && item === t) controller.focusItem(item.getAttribute("data-plan-item") ?? "");
        return true;
    };
    const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
        const bodyEl = focusBodyRef.current;
        const t = e.target as HTMLElement;
        // Keys typed in portalled content — an open popover's body, a toolbar
        // menu — bubble here through the React tree; they are not the canvas's.
        if (bodyEl === null || !(t instanceof Node) || !bodyEl.contains(t)) return;
        if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable) return;
        // Nor is a key something nearer already handled — an open overlay's
        // Escape (its layer listens on the document, ahead of the canvas), a
        // widget in an expand render, a nested canvas's own ladder.
        if (e.defaultPrevented) return;
        // A key the canvas acts on goes no further than the Plan (#1398): the page's own `[`, `]` or Esc never hears
        // what pans, steps or climbs the ladder here.
        if (canvasKey(e, bodyEl, t)) takeKey(e);
    };

    // Focus landing on the grid itself (it is the tab stop while no mounted
    // row holds it) goes on to a row: the one that held it, else the
    // selection, else the first — scrolled into view first if it must be.
    const onGridFocus = (e: FocusEvent<HTMLDivElement>) => {
        if (e.target !== e.currentTarget) return;
        const snap = controller.getSnapshot();
        const keys = new Set(navItems.map((it) => it.key));
        const selected = snap.store.ui.selected !== null ? rowItemKey(snap.store.ui.selected) : undefined;
        const target = snap.nav.active !== null && keys.has(snap.nav.active) ? snap.nav.active
            : selected !== undefined && keys.has(selected) ? selected
                : navItems[0]?.key;
        if (target !== undefined) controller.focusItem(target, "auto");
    };

    // Where the focus is in the canvas now (#1398): a run taking it — a click into it — is owed its rows as they land; any
    // other item it lands in owes nothing. The canvas's own surface, holding it while something is owed, changes nothing.
    const onBodyFocus = (e: FocusEvent<HTMLDivElement>) => {
        focusIn.current = true;
        const bodyEl = focusBodyRef.current;
        if (bodyEl === null || e.target === bodyEl) return;
        const key = gridItemOf(e.target, bodyEl)?.getAttribute("data-plan-item");
        const run = key === null || key === undefined ? undefined : body.items.find((it) => it.kind === "band" && bodyItemKey(it) === key);
        owedFocus.current = run?.kind === "band" ? { band: run.band, waits: [] } : null;
    };

    // A carry whose reader left the canvas ends where it began (#825).
    const onBodyBlur = (e: FocusEvent<HTMLDivElement>) => {
        if (editStore.carry === null) return;
        const next = e.relatedTarget;
        if (next instanceof Node && e.currentTarget.contains(next)) return;
        carry.cancel();
    };

    const main = (
        <Box
            ref={focusBodyRef}
            // The keyboard surface and the focus anchor, but not a tab
            // stop: the grid's one stop is its active row (#819).
            tabIndex={-1}
            css={styles.body}
            data-plan-body
            onFocus={onBodyFocus}
            onBlur={onBodyBlur}
            // The bound lives HERE, not on the frame — the attribute is
            // the contract (jsdom resolves no Chakra classes).
            data-plan-bounded={frameFills ? "" : undefined}
            // The narrow layout is in charge (its recipe rules key on it).
            data-plan-narrow={narrow ? "" : undefined}
            // The right axis's rail is after every plot (#1750): the plot no longer ends at the canvas's edge, so the
            // recipe draws its last day's rule, and the ruler its last period's line, where they part it from the rail.
            // A phone's cards have none.
            data-plan-railed={rail && !narrow ? "" : undefined}
            // The gutter's width, where the rows' template and its rule read it.
            style={GUTTER_STYLE(gutterW)}
            // The source is not exhausted: the counts across this body
            // cover the loaded windows (`PlanTransport.partial`).
            data-plan-partial={partial === true ? "" : undefined}
            // A narrowing of the paged rows resolving (#1344), or Home or
            // End's window read: the rows it
            // showed stay, retained (#1398, CL8, CL10) — readable,
            // focusable and selectable, aria-disabled, taking no drag, no
            // drop and no carry until it lands — busy, as the frame's main
            // says.
            aria-disabled={retained ? true : undefined}
            // Bounded, the canvas fills the frame's main and scrolls its
            // own rows. Grown with its rows, it keeps its own height —
            // never shrunk to main's — so a host that bounds the frame is
            // seen to cut it off (`useHostBound`).
            onKeyDown={onKeyDown}
            onClickCapture={overlayHandlers.onClickCapture}
            onPointerOver={overlayHandlers.onPointerOver}
            onPointerOut={overlayHandlers.onPointerOut}
        >
            {narrow ? (
                <PlanNarrow
                    styles={styles} index={index} derived={derived} view={view}
                    dense={dense} storageKey={storageKey}
                    expandBody={expandBody} expandGutterBody={expandGutterBody}
                    canExpand={canExpand} partial={partial} fill={frameFills}
                    // The Rows tab counts what a paged source does once it has counted itself — the rail's count — and
                    // waits while a new narrowing's rows are read, the last one's standing in (#1398, CL13).
                    pagedCount={paged && !paging.replacing ? paging.total : undefined}
                    // The Measures tab counts the chart rows the source makes — exact where each entry makes as many, not
                    // counted where that varies — never what has loaded (#1398).
                    pagedMeasures={pagedMeasures}
                    // Where each entry is a group (#1710), the source's count is the Groups tab's, never the Rows tab's.
                    entriesAreGroups={countsGroups}
                    failures={paging.failures} onRetry={controller.retry}
                    paging={narrowPaging} marks={marks} noun={rowsNoun}
                    // Its cards wash as the rows do while their cells are read, and say which rows they draw, for the
                    // rows' nested series to be read for them (#1438).
                    unread={unreadOrInFlight} onShown={onNarrowShown}
                    // The width its cards' columns share is the plot the window's period is weighed on (#1740).
                    onPlot={windowHold.layOut}
                    // Keep revealed group windows resident on the Groups tab (and opened halls) without lifting eviction on Rows (#1813).
                    onKeepGroups={controller.setKeepLoaded}
                />
            ) : (<>
                <VirtualRows
                    height={frameFills ? undefined : height}
                    maxHeight={frameFills ? undefined : maxHeight}
                    fillParent={frameFills}
                    // While undecided on a host bound (#1805), hold off
                    // mounting rows beyond main's height — and mount none when
                    // the rows' extent already clears it, since layout will
                    // decide bounded vs unbounded before paint.
                    mountHeight={hostBound.mountHeight === undefined ? undefined
                        : bodyExtent > hostBound.mountHeight ? 0 : hostBound.mountHeight}
                    // Every body item pins the exact height it gives the
                    // frame in `sizes` — `RowShell` sets `height: {h}px`
                    // from the same `rowHeight()`, a group band or a links
                    // focus band the geometry table's (#817), and the R2
                    // render pins its clamped `px`. Measuring fixed-height
                    // rows drifts under fractional zoom and paints hairline
                    // seams (#533).
                    measureRows={false}
                    scrollToIndex={target.toIndex}
                    scrollNonce={target.nonce}
                    scrollAlign={target.align}
                    // The rows' container IS the treegrid (#819): every
                    // body item is a row of it, the pinned rows join by
                    // `aria-owns`, and its count is the total (#1398,
                    // CL12) — a run not read is one row of it that counts
                    // as the rows it stands for.
                    rowsRef={gridRef}
                    rowsProps={{
                        role: "treegrid",
                        "aria-label": words.m.gridLabel(),
                        "aria-rowcount": places.count,
                        ...(pinned.length > 0 ? { "aria-owns": pinnedId } : {}),
                        // The tab stop while no mounted row holds it.
                        tabIndex: 0,
                        onFocus: onGridFocus,
                    }}
                    onRangeChange={paged ? onRangeChange : undefined}
                    // Unbounded, a large canvas mounts only what its
                    // scrolling ancestor shows (#812) — the same threshold
                    // whatever the source. A smaller paged canvas mounts
                    // every row and still reports which are on screen.
                    virtualizeUnboundedAt={VIRTUALIZE_UNBOUNDED_AT}
                    scrollElRef={scrollElRef}
                    onViewport={onViewport}
                    header={header}
                    sticky={stickyParent}
                    // R1 ribbons — the K8 vocabulary over the gathered
                    // family (ribbons need width — never on the narrow
                    // layout). They are their own part (#811): a throw
                    // while laying them out loses the ribbons, not the
                    // canvas. `null` without a links focus, never
                    // omitted: the rows' box stays put, so no row
                    // remounts as the ribbons come and go.
                    overlay={<>
                        {ribbonRows !== undefined && linkRowKeys !== undefined ? (
                            <PlanPartBoundary part={LINKS_LAYER} resetKey={linkRowKeys} styles={styles}>
                                <LinksOverlay styles={styles} links={everyLink?.links ?? data.links} visibleKeys={linkRowKeys} every={everyLink !== undefined}
                                    body={ribbonRows} beyond={beyond} scale={scale} element={linkedElementOf}
                                    gutterPx={gutterW} railPx={railPx} lanes={lanes} standBack={standBack}
                                    frame={frameFills ? frameRefs : undefined} unlink={unlink} />
                            </PlanPartBoundary>
                        ) : null}
                        {/* Connect's draft line (#1541, U10), while its tool is held: with or without a links focus. */}
                        {connecting !== undefined && <ConnectOverlay styles={styles} store={editStore} gutterPx={gutterW} railPx={railPx} />}
                    </>}
                    count={body.items.length}
                    // Heights move at a constant count — a chart toggle, a
                    // focus stripping every other row, a band landing as
                    // rows — and the frame re-measures from these alone.
                    sizes={body.heights}
                    getItemKey={body.itemKey}
                    anchorable={anchorable}
                    // Where the scroll rests, persisted and restored as a
                    // row (#813).
                    onAnchorChange={onAnchorChange}
                    restoreAnchor={anchor.restore}
                    renderRow={renderRow}
                    headerZIndex={5}
                    rootCss={styles.root}
                />
                {/* The gutter's right rule, a separator a drag or a key moves (#1680's review). */}
                <GutterHandle styles={styles} width={gutterW} bounds={handleRange} label={words.m.gutterHandle()}
                    apply={applyGutter} commit={commitGutter} dragging={dragGutter} />
            </>)}
            {barLegend !== undefined && <PlanBarLegend legend={barLegend} styles={styles} />}
            <PlanOverlays anchors={anchors} styles={styles} storageKey={storageKey} />
            <PlanAnnouncer />
            {/* The keyboard's move (#825): what a carry does, said as it
                happens, and how to begin one — every element that moves
                is described by it. */}
            <PlanCarryAnnouncer store={editStore} />
            {moveSurface !== undefined && <VisuallyHidden id={helpId}>{words.m.moveHelp()}</VisuallyHidden>}
        </Box>
    );

    return {
        provide,
        // The geometry as CSS variables — every height the recipe draws that
        // the model also computes reads one of these, from the frame's
        // wrapper down.
        vars: geometryStyle,
        bound,
        main,
        chrome: {
            words, styles, storageKey, scale, slices, windowParts, lead: windowLead, moveWindow, knownTime, periodMode, rowsPart, eventParts, nouns, rowsNoun, countsGroups, windowError,
            affordances, resolutions,
            // The grain folds the canvas's root groups (#632); below 480px the
            // narrow layout's Groups · Rows tabs own them, so nothing is left
            // for the segment to do there.
            grain: hasRootGroup && !narrow ? grain : undefined,
            transport, search, diagnostics,
            cold, busy: frameBusy, pitch: geometry.row,
            history: historyProps, sessions, where,
            events: kinds.length > 0 ? eventEditing : undefined,
            // No command writes while a run is out (R2), nor while what the canvas shows stands in, retained (CL8).
            writable: !locked && !retained,
            optimise: kinds.length > 0 ? {
                toolbarItem: optimiseParts.toolbarItem, banner: optimiseParts.banner, line: optimiseParts.line, legend: optimiseParts.legend,
                flash: landing.lit && optimised !== undefined, backlogFlash: landing.lit && optimised?.backlogChanged === true,
                landing: { ref: landingRoot, attributes: landing.attributes, css: landingStyles.main },
            } : undefined,
            cells: lead.cells,
            placings: events !== undefined ? placings : undefined,
            linksOver: linksOverCap,
            over,
            barLegend,
            tools: toolsChrome,
            footer: data.footer,
            id: getSomeorUndefined(data.id),
            narrow,
            inspect,
            selectEvents,
            takesCards,
            takesEvents,
            patchKinds,
        },
    };
}
