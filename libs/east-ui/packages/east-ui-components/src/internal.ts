/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `@elaraai/east-ui-components/internal` — the building blocks this package's
 * renderers share, for the sibling renderer packages whose components are made
 * of the same parts: e3-ui-components' Plan (#1177), Sheet (#1179),
 * Flowchart (#1243) and Schematic (#1384), which moved out of this package.
 * Not an API for apps, and not held stable: an app
 * renders through the public entry, and a sibling renderer package moves with
 * this one.
 *
 * @packageDocumentation
 */

// Kept state (see platform/kept.ts): the one way a renderer keeps state in the
// browser — a value read before the first draw and written before its task
// ends, its codecs and the readers of plain view state's shape; another store
// cleared with it at a sign-out.
export {
    kept, useKept, useKeptValue, keptText, keptFlag, keptBytes, keptJson, keptRead, NOT_KEPT, onClearKept, endKept, keptName, resetKept,
    type Kept, type KeptCodec, type KeptOptions, type KeptReader,
} from "./platform/kept.js";
// A developer's debug flag, set by hand in the browser's console.
export { debugFlag } from "./platform/debug-flag.js";
// Formatting: a tick's spec and printers, a date pattern's printer and reader,
// the theme's colour lookup, and a density's row heights.
export { formatDatePattern, parseDatePattern, tickFormatter } from "./charts/spec/tick-format.js";
export type { TickFormat } from "./charts/spec/context.js";
// A chart curve's visx curve: the Plan's chart rows draw a layer's curve as a Chart does (#1753).
export { curveFor } from "./charts/spec/marks.js";
export { resolveColor, useDensityHeights } from "./collections/shared/helpers.js";
// The review chrome's foot, its toolbar item, and the decision column's width.
export {
    DECISION_WIDTH, ReviewFoot, reviewToolbarItem, type ReviewFootLabels, type ReviewFootModel, type ReviewToolbarLabels,
    type ReviewToolbarOptions, type ReviewToolbarRanks,
} from "./collections/shared/review.js";
// Row virtualization, and a paged source's windows: their scroll geometry
// (the window ledger), which of them are resident, and a key search's query
// as its `seek` asks it — the paged Plan's and the paged Sheet's (#577).
// A row's measured height on the device-pixel grid the frame places its rows on — what a collection measures its rows'
// estimates from (#1398, CL8); where the rows a collection draws as runs stand, which the frame anchors on (#1424); and
// the sections whose first rows stick under the header — the Roster's work requirement over its people (#1568). And how long
// a view holds still before the frame says its scroll rests, which a paged reader asks for its rows by: what a test of
// what a stop reads waits past (#1711).
export {
    INTENT_DWELL_MS, VIRTUALIZE_UNBOUNDED_AT, VirtualRows, devicePixels, type RowRuns, type RowsViewport, type StickySection,
} from "./collections/virtual-rows.js";
// What scrolls a frame's rows, for a row taller than the view — an unloaded run — to draw what of it is in view, and
// which row shows at the top of the view, for the row that says something once there (#1398); and where the frame placed
// the row being drawn, which places the dashes of a grid's fill extent on one rhythm down its rows (east-workspace#1915).
export { useRowTop, useRowsScroll, useRowsTop, type RowsScroll } from "./collections/rows-scroll.js";
export { snapshotOf, windowedSourceOf, type WindowedSourceValue } from "./collections/windowed-source.js";
export {
    createLedger, documentHeight, elementAtOffset, elementsIn, isObserved, isRated, observeWindow, offsetOfElement,
    offsetOfWindow, reseed, rowsIn, slotHeight, windowAtOffset, type WindowLedger, type WindowMeasure,
} from "./collections/window-ledger.js";
export {
    DEFAULT_RESIDENCY, NO_RESIDENCY, advance, demandRange, isEmpty, leftRun, pin, residentWindows, step, travelOf, trim, unpinAll,
    type Residency, type ResidencyOptions, type Travel,
} from "./collections/window-residency.js";
// A key search pick's hand-off of the keyboard to its host's view, once the match lands and the box has let it go (#1398).
export { createPickHandOff, usePickHandOff, type PickHandOff, type PickingSource } from "./collections/key-search/hand-off.js";
// Density, the drag grammar's IR veto, and its slot codecs.
export { DensityProvider, useDensity } from "./contracts/density.js";
export { keptDropCheck, useIRCanDrop, type CanDropFn } from "./dnd/ir-can-drop.js";
// A part's own pointers (`src/pointer/`): the one rule a gesture in flight is held to, a surface's handlers over it, a drag
// that follows the pointer that pressed, and the fingers a surface holds.
export { makeGestures, pointerState, type GestureHost, type Gestures, type PointerRead, type PointerState } from "./pointer/gestures.js";
export { capturePointer, useSurfaceGestures, type SurfaceGestures, type SurfaceOptions } from "./pointer/surface.js";
export { followPointer, type PointerFollow, type PointerPress } from "./pointer/follow-pointer.js";
export { makeTouches, pinchMoves, type PinchStep, type TouchBegan, type TouchPoint, type Touches } from "./pointer/touches.js";
export { dateTimeSlot, numberSlot, stringSlot } from "./dnd/slot-key.js";
// The dashed mark of an empty place that takes a drop, its words the host's: a Studio visual's empty well (#1672).
export { DropHint, type DropHintProps } from "./dnd/drop-hint.js";
// An edit refused where it was tried, the item's red edge and its reason under it: every e3-ui builder's locked rows (east-workspace#2079).
export { clearRefusedEdit, refuseEdit, useRefusedDrag, type RefusedDragHandle } from "./editing/refused-edit.js";
// The date field's parts and its conversions — the Sheet's date editor.
export { CompoundDateField, CompoundDateInput, CompoundDateSegment } from "./forms/input/date/index.js";
// A combobox's text, held by React, committed at once, so Zag's write of it never lands over a later key — the Sheet's
// enum and person editor (east-workspace#1779).
export { commitTypedText } from "./primitives/typed-text.js";
export { dateToCalendarDate, dateValueToDate } from "./forms/input/index.js";
// The editing session's parts: its bar, a draft's presentation and checks, its words, and the data set it belongs to.
export { HistoryBar } from "./editing/HistoryBar.js";
// What the automatic Saves of a page still have to send: for who ends the page as it is left.
export { flushAutosaves } from "./editing/use-autosave.js";
// How many changes a session holds as a person counts them, a row moved under another key one (east-workspace#1709): what
// the bar's count says, and a builder's own count of its changes.
export { changeCount } from "./editing/change-count.js";
// What a host compares an entry's draft with, a row moved under another key compared with the row it was (east-workspace#1709):
// never a new row, which a discard would drop while its removal under the key it left stood.
export { baselineOf } from "./editing/baseline.js";
// An entry's three-way merge, for a host that reads what a conflict's other side would leave of a draft: the Sheet's
// cells from data a conflict changes (east-workspace#1915).
export { EntryMerger } from "./editing/merge.js";
export { EditingScope } from "./editing/scope.js";
export {
    CLEAN_DRAFT, boundedReadiness, conflictMarks, kindOfIssue, normalizeDraft, presentDraft, raiseIssue, wholeEntryReadiness, type ConflictMarks,
    type DraftPresentation,
} from "./editing/draft.js";
export { DRAFT_ISSUE_TEXT, SESSION_TEXT, type EditHistoryWord } from "./editing/messages.js";
// What a session is bound to from a collection's editing declaration, as every renderer binds one: its Save and that
// Save's draft form among it (#1620).
export { bindingOf } from "./editing/kept.js";
// A value a host keeps beside a session's drafts through a reload, gone with them: the Sheet's day of each of its drafts,
// where its host picks the day its cells are read at (east-workspace#1844).
export { keptBesideDrafts } from "./editing/keep.js";
// How many times in a row a session sends a refused Save again itself: what a builder's run hands its draft over again by,
// after a call the source refused for the same reason (east-workspace#1622, rule 12).
export { RESENDS as SAVE_RESENDS } from "./editing/session.js";
// Whether a page before this one sent a request that a session asks about again: a record's line then makes no new Save of it
// (east-workspace#2168); and the requests of this page without an answer, by which whoever ends it tells the next page of those
// that no source was handed. And whether something has been waited for for long, as every surface counts it.
export { requestHandedInBefore, requestsWithoutAnswer } from "./editing/session.js";
export { LATE_MS, useLate } from "./editing/late.js";
// Why a Save is not in that nobody refused, and that one has no answer yet, in English: what a write made outside a session
// says of itself too. And what a popover says that asked a session for such a Save. The session's own words are here as
// well as on the public entry, which a module read without a page cannot load.
export { NOT_SAVED, NO_ANSWER, editingMessages, sentenceWith, unsavedText } from "./editing/messages.js";
export type { NotSaved, NotSavedWhy } from "./editing/session.js";
export { type EditSource, type EditWindow } from "./editing/use-edit-session.js";
export { entryLookup, editWindow, type CarriedEntry, type EntryLookup } from "./editing/carried.js";
// A version 4 UUID that falls back to `crypto.getRandomValues` on pages served over plain HTTP (no `crypto.randomUUID`).
export { randomUuid } from "./editing/keys.js";
// When a host that draws what a Save landed lets it go (`EditSession.landed`): the one rule that tells rows read before a
// Save from rows read since — the Schematic's windows and a schedule's cells read by it, the Sheet's pages and the Plan's
// windows by whether they stand from before the revision their source reads at now.
export { readBeforeSave, readBeforeSaves, standingBeforeSave } from "./editing/landed.js";
// The Slice: its bound range, the brush, the rail's toolbar items, and density.
export { boundRangeDomain, boundRangeHistogram } from "./platform/slice/index.js";
export { BrushStrip, type BrushBucket, type BrushStripProps, type BrushWords } from "./slice/brush-strip.js";
// The span a brush's track covers: its data, and every window it holds with it — the Plan's horizon's (#1680's review);
// the edge a gesture holds in place, which a host keeping its window within limits holds (#1710).
export { brushHorizon, type BrushHeld } from "./slice/brush-math.js";
export { SliceDensityContext } from "./slice/density.js";
export { railAffordanceKinds } from "./slice/rail-kinds.js";
export { HOST_RANK, useSliceToolbarItems } from "./slice/rail/index.js";
// The rail's shared visual layer over the rail engine (#1673), for a rail whose filters are its host's own — a Studio
// page's jq filters: the toolbar items a model's affordances fold into, and the row of filter chips they are drawn as;
// and a host's chip that rides in a record rail after its fields, folding with them: the Record's hidden columns
// (east-workspace#1844, A6-9).
export { useSliceRailItems, type SliceRailDescriptor, type SliceRailExtra, type SliceRailModel } from "./slice/rail/toolbar.js";
// The app's own items in a builder's toolbar (east-workspace#1844): each the toolbar's own item, the one More menu they
// gather in where the row cannot hold them, and where a builder places them among its own — after its title, and before
// the Elara eye and the history.
export {
    APP_MORE_RANK, appToolbarItems, placeAppItems, useToolbarWithApp,
    type AppItemChoice, type AppItemMenu, type AppItemPress, type AppToolbarItem, type AppToolbarItems,
} from "./toolbar/app-items.js";
// The toolbar's More, which the app's items gather in, and which a host folds controls of its own into past the first:
// the Record's cases on its ticked rows (east-workspace#1915, B5-12). A press is handed More's button, which what it opens
// hangs from.
export {
    ToolbarMore, type ToolbarMoreAttributes, type ToolbarMoreChoice, type ToolbarMoreLine, type ToolbarMorePress, type ToolbarMoreProps,
} from "./toolbar/more.js";
export { toolbarMessages, type ToolbarMessages } from "./toolbar/messages.js";
export { SliceFilterChips, type SliceFilterChip, type SliceFilterChipsProps } from "./slice/filter/chips.js";
export { useSliceDensity } from "./slice/density.js";
export { SliceRangeContent } from "./slice/range/index.js";
export { type SliceRangeBounds } from "./slice/range/editor.js";
export { RecordSliceBrush } from "./slice/record/brush.js";
// The rail's field chip, for a result a host shows as one: a Find fix's, which its × clears (#1342), and the Record's
// hidden columns, its flag what they hold (east-workspace#1844); and its choice chips and quiet reset, for choices a host
// offers as the rail does: a Sheet's views, folded with its key search (#1345).
export { SliceChoiceGroup, SliceClearButton, SliceFieldChip, type SliceChipFlag, type SliceChoice } from "./slice/choice.js";
export { RecordSliceFieldEditor, RecordSliceSummary, RecordSlicesSummary, recordSliceNoun, useRecordSliceToolbarItems, useRecordSlicesToolbarItems } from "./slice/record/index.js";
// How the rail words a source's choice — `Status: Ready` — for a host that names choices as the rail's `Replaces …` does:
// the Sheet's line for a row its narrowing hides, naming the filters that hide it; and the choice alone — `Standard,
// Priority` — for the Flowchart's line naming the picks its details weigh (#1522).
export { recordChoiceLabel, recordChoiceSummary } from "./slice/record/value.js";
// A record source's count, handed to its builder as soon as it lands, before its pages (#1398, problem 23).
export { useRecordSliceCount, type RecordSliceCount } from "./slice/record/count.js";
export { prepareRecordSliceSave, RecordSliceSaveNotice } from "./slice/record/save.js";
export { recordSliceWindow, recordSliceDomain, recordSliceWindowFits, setRecordSliceWindow, clearRecordSliceWindow } from "./slice/record/range.js";
// Whether a record Slice still holds its seed — its `initial`, written over by nothing — which a builder's restored view replaces;
// and where its narrowing's rows sit in the record, which of some rows — or of the record's own, by position — it holds, and where
// a key lands in the record's own order (#1349) — the Sheet's lens and its key search; and the cells of a series or a summary index its
// binding lists, counted and read, the rows of several of its record's keys in one read, and the revision its record is
// read at (#1039) — the Plan's events; a window of its record's own rows, by position — the Schematic's Find (#1404); and an
// area index's cells, counted and read, the bounds of a density raster's searches and the entries of some of their runs,
// and another record's rows under the keys the cells' and the runs' entries name — the Schematic's window and its details
// (#1393); and a generated index's `on` printer, which those searches name its leading values with (#1432); and where a
// key lands among the rows a page holds of a source — the scope's, on a scoped page — those rows by their place, which of
// them a narrowing holds, and where a narrowing's rows sit among them: every builder's Search Records, and the Sheet's rows
// and its lens (#1621).
export {
    recordSliceSeeded, recordSlicePlace, recordSliceWithin, recordSliceWithinAt, recordSliceSeek, recordSliceCellRuns, recordSliceCellEntries,
    recordSliceCellJoins, recordSliceContainsAll, recordSliceReadEntries, recordSliceRows, recordSliceRevision, recordSlicePage, recordSliceBounds, recordSliceRunEntries, recordSliceRunJoins,
    recordSliceOnPrinter, recordSlicePosition, recordSliceKeySearch, recordSliceBasePage, recordSliceBaseWithinAt, recordSliceBasePlace,
    recordSliceSetPrefixCanSearch, recordSliceSetPrefixCount, recordSliceSetPrefixPage,
} from "./platform/slice/record.js";
// The cells a reader keeps of an index for its record's revision — a builder's shading's, a horizon's — and the record's
// totals a tile, which a horizon's bars read (#1732), and a Plan's group rows read under a narrowing each (#1716); and the
// one rule every reader of a record Slice's cells asks them by, a batch at a time, a read on its way never given up while
// the next is counted (#1797, #1808): the kept cells', a schedule's event kinds' and a Plan's nested rows'.
export { recordSliceBatchesAsked } from "./platform/slice/asked-batches.js";
export { RecordSliceKeptCells } from "./platform/slice/kept-cells.js";
export { recordSliceTotals, recordSliceTotalsOf, type RecordSliceTileTotals } from "./platform/slice/record-totals.js";
// The UI store, tracked reads, what it keeps under a key read as a type — nothing, where an earlier release kept it under
// another (#1758) — and the boundary a renderer's East calls run in.
export { getStore, initializeStore, trackKey, decodeStored } from "./platform/state-runtime.js";
export { createTrackedRead, awaitTracked } from "./reactive/tracked.js";
export { PagedScan, SCAN_CONCURRENCY } from "./collections/paged-scan.js";
export { EastErrorBoundary } from "./reactive/error-display.js";
// Where a form's `Option<Variant>` fields sit, which a step into one goes through its `some` to reach the case it holds,
// and an option's value or `undefined`: the Sheet's action forms and its variant column's form popover
// (east-workspace#1955) — here as well as on the public entry, which a module read without a page cannot load.
export { getSomeorUndefined, optionalVariantPaths } from "./utils.js";
// When a layout measured as the page lays it out is measured again, before the browser paints: the one clock of every
// measured fold — the Dock's tab row here, a ruler's labels, a cell's chips and a bucket cell's tiles beside it.
export { useMeasureAgain, type MeasureAgain } from "./hooks/useMeasureAgain.js";
// Keyboard and sizing primitives, and a control's touch target on a coarse
// pointer — its halo, the row's widths kept (#346, #1221).
export { radioGroupKey } from "./primitives/radio-group.js";
// What the focus can go to: where a library's frame sends it as the library shows again (east-workspace#1891).
export { FOCUSABLE } from "./primitives/focusable.js";
export { parseCssSize } from "./style/parse-size.js";
export { coarseHitArea } from "./style/hit-area.js";
// Where a popover opened inside a builder's frame keeps to (#1393): the frame's sides while it fits between them.
export { frameBounds } from "./overlays/popover/frame-bounds.js";
// The Plan's slot recipe: in the theme with every recipe, and its geometry measured against it.
export { planSlotRecipe } from "./theme/slot-recipes/plan.js";
// How wide the Record draws a folded column group's stand-in, as its recipe draws it (east-workspace#1844, A7); and the
// least width its columns that scroll keep beside the ones it holds at its ends (east-workspace#1915).
export { FOLD_WIDTH, HELD_MIN_SCROLL } from "./theme/slot-recipes/record.js";
// A slot recipe's styles made once for the theme and its variants: what a part drawn often reads (#1398, CL9); and a
// slot's styles as their class, made once for the theme: what a part drawn a thousand times at once draws plain elements by.
export { useSlotClass, useSlotStyles, type SlotStyle, type SlotStyles, type SlotVariants } from "./theme/slot-styles.js";
// The theme colour tokens a Schematic's colour may name (D14): what its Issues tab holds a colour to (#1391).
export { schematicColorTokens } from "./theme/slot-recipes/schematic.js";

// The display parts a Record draws in its own cells, from a payload it builds for each (east-workspace#1726): a series as a
// Trace's one track, and a value against its max as a Meter's bar.
export { EastChakraTrace, type TraceValue } from "./display/trace/index.js";
export { EastChakraMeter, type MeterValue } from "./display/meter/index.js";

// The Chooser: a searchable, sectioned single-choice list with reasons (#1322).
export { Chooser, type ChooserOption, type ChooserOptionState, type ChooserProps, type ChooserSection } from "./pick/chooser/index.js";
// The Pick panel's search band and empty line, for a list drawn as a Pick panel's: the Record's Columns pane
// (east-workspace#1844, A6-7).
export { PickEmpty, PickSearch, type PickSearchProps, type PickSurface } from "./pick/panel/search.js";

// The foot of rows that page — the design system's footer band: its range line and its page buttons — for a host that
// pages rows of its own: a Studio visual's records, list, summary and pivot (#1667); and where a page stands among its
// rows, which its range line says.
export { PageButtons, PageFoot, PageRange, type PageButtonsProps, type PageFootProps } from "./collections/pagination/page-foot.js";
export { pagePlace, type PagePlace } from "./collections/page-place.js";
// The foot under a list in a builder's pane — what the list hides and its Show all, a host's notes — for a list drawn
// outside the Library: the Schematic's Index's notes, and the Record's Columns pane (east-workspace#1844, A6-9).
export { PaneFoot, PaneFootHidden, PaneFootNote, type PaneFootAttributes, type PaneFootHiddenProps } from "./collections/shared/pane-foot.js";

// A Deck's cards by group — its heads, its cards painted by status, as a grid or a list — and how a card's status is drawn,
// for a host that reads its cards elsewhere: a Studio visual's deck (#1879).
export {
    DeckCard, DeckCards, StatusTag, resolveStatus, statusVars,
    type DeckCardAttrs, type DeckCardProps, type DeckCardsGroup, type DeckCardsProps, type DeckItemValue, type DeckStatusesValue, type ResolvedStatus,
} from "./collections/deck/cards.js";
// The metric chip's frame — the design system's DeltaPill — around a value a renderer has as text: a Studio KPI's change (#1671).
export { MetricChipFrame, type MetricChipFrameProps, type MetricChipTone } from "./display/metric-chip/index.js";
// The drawer's content, open as its host says, around what the host draws in it: a Studio tile's Show rows (#1671).
export { DrawerContent, type DrawerContentProps, type DrawerOpenInputValue } from "./overlays/drawer/index.js";

// Paged builder palettes reuse the Library face, its search box — finding within the tab alone, through its
// source's part of the rail (#1340, ruling 11) — and the shared bounded window plan; and a builder's own tab — the
// Schematic's Index (#1389) — its search box and its empty state.
export { LibraryCard, LibraryEmptyState, LibrarySearchBox } from "./collections/library/index.js";
// Its page — what a host whose figures swap with its rows waits on, the Calendar's Backlog count (#1424).
export { PagedGallery, PagedLibrary, PAGED_LIBRARY_PAGE, type LibraryPageSource, type PagedLibraryGallery, type PagedLibrarySearch } from "./collections/library/paged.js";
// What a search of a record through its source's part reads, the rail's choices kept: a paged tab's, and the
// Schematic's Index's over a kind read by area (#1393).
export { pagedSearchFields, pagedSearchTarget, pagedSearchWhere, type PagedSearchTarget } from "./collections/library/paged-search.js";
export { SEARCH_DELAY_MS } from "./slice/record/index.js";
// A tab's count while a builder's rail narrows it: over resident cards, and over a paged record (#1339, #1341).
export { narrowedCount, pagedCount, type CountWords, type PagedCountSource } from "./collections/library/count.js";

// One way to show a read in flight or failed (#1398): the unloaded run and its placeholder shapes, the narrow
// layouts' placeholder card, a row's skeleton bar (#1764), the region wash, a failure said once — a row grid's line, a
// region's box — and an empty region said once in the line's slot, the reveal's one clock (CL4) — a builder's, around
// its frame, which its parts read where they show — their words, and the retained treatment's recipe parts; and the
// footer's one loading line with the rail's fit (CL3).
export {
    REVEAL_DELAY_MS, REVEAL_HOLD_MS, revealStep, useLoadingReveal, type RevealState, type RevealStep, type RevealTimings,
    LoadingReveal, useRevealed, type LoadingRevealProps,
    barShare, runRows, runView, type RunGeometry, type RunGroup, type RunSlot, type RunView,
    LoadingEmptyLine, LoadingFailedBox, LoadingFailedLine, LoadingRowBar, LoadingWash, PlaceholderCard, PlaceholderShape, placeholderAlign,
    type LoadingEmptyLineProps, type LoadingFailedBoxProps, type LoadingFailedLineProps, type LoadingRetry, type LoadingWashProps, type PlaceholderCardProps,
    type PlaceholderKind, type PlaceholderShapeProps,
    UnloadedRun, type RunCell, type RunFailure, type RunGridCell, type UnloadedRunProps,
    loadingMessages, type LoadingMessages,
} from "./collections/loading/index.js";
export { retainedColumn, retainedRow } from "./theme/slot-recipes/loading.js";
export {
    FooterMore, LoadingLine, footerCut, loadingLineText, measureFooter, useFooterFit,
    type FooterMoreProps, type LoadingLineProps, type LoadingLineText, type LoadingLineValue,
} from "./layout/builder-frame/loading-line.js";
export { FOOTER_UNFIT, fitFooter, type FooterFit, type FooterFitInput, type LoadingLineForm } from "./layout/builder-frame/footer-fit.js";
// Whether a pane's body is drawn in a phone's drawer: a builder's inspector draws its phone form there (SH12).
export { FrameDrawer } from "./layout/builder-frame/drawer-context.js";
// The pane a part of a builder is drawn in, and the tab of it, as the part opens them: a form an issue gone to asks a
// field of (#1585); and the pane as the part closes it: a phone's list that sends the viewer to main — or, taken to the
// frame's whole body, steps it back to its width: Details' Edit in sheet (a hand test, 8 Dec 2026).
export { FramePane, type FramePaneHandle } from "./layout/builder-frame/pane-context.js";
export { DockTab, type DockTabOpen } from "./layout/dock/tab-context.js";
export { DockWhole, type DockWholeStep } from "./layout/dock/whole-context.js";
// Whether the frame's main is covered by a pane taken to the whole body, inert and seen by no one: a part of main that
// reads its own width keeps to what it read while seen — the Record's held columns.
export { FrameMainCovered } from "./layout/builder-frame/main-covered.js";
// A head's band that pins at the top of its scroll body while its place has scrolled out, as a compact bar — Details'
// eyebrow, marks and steps (the designer's Details steps card, 8 Dec 2026); the same bar for a head that keeps its own
// look, pinned while the head has scrolled out — every builder's inspector's; and one line of words cut at a whole word
// with `…`, which their leads and their titles are drawn as.
export { PinnedBand, PinnedBar, type PinnedBandProps, type PinnedBarProps } from "./layout/pinned-band/index.js";
export { WordsLine, wordsCut, type WordsLineProps } from "./typography/words-line/index.js";
// What a menu or a Select's list draws in: floating, or a view over the builder in a phone's frame (ruled 4 Nov 2026).
export { FrameMenuLayer, FramePhoneLayer, FrameSelectLayer, type FrameMenuLayerProps, type FrameSelectLayerProps } from "./layout/builder-frame/frame-layer.js";
// Whether a portaled layer is open over the frame, or a control in it takes Esc itself (#1817).
export { escapeTakenWithin, layerOpen } from "./layout/builder-frame/view-escape.js";
// The snap grid's pure layout model (#1962): a page's tree of tiles and groups, laid out to its room on a px grid, and
// what each gesture does to it — what a builder's inspector, its phone preview's wireframe, a page's publish check and
// Studio's layout tests share with the grid renderer; and the cells read as that tree, and a size written back as East
// holds it, and said in the canvas's words.
export {
    EDGE_BAND, FIXED_MOST, LAYOUT_DEFAULTS, SHARE_LEAST, SNAP_GRID_CELL, SNAP_GRID_GAP, SNAP_GRID_STACKED_BELOW,
    content as layoutContent, dropAt, equalShares, fill as layoutFill, find as findNode, fixed as layoutFixed, landingOf, layoutPage, neighbourOf,
    pageArea, placeSlots, placeTile, removeTile, share as layoutShare, sizeAs, sizeBy, sizeTo, tidy, treeOf, turn, walk as walkNodes,
    type LayoutArrow, type LayoutAxis, type LayoutBox, type LayoutDirection, type LayoutDrop, type LayoutEntry, type LayoutExtent,
    type LayoutGroup, type LayoutLanding, type LayoutNode, type LayoutOptions, type LayoutPrefer, type LayoutRoom, type LayoutSide,
    type LayoutSize, type LayoutSizeKind, type LayoutTile, type PageArea, type PageLayout, type TileContent,
} from "./layout/snap-grid/layout.js";
export {
    SNAP_GRID_GAP_PX, entryOf as snapGridEntryOf, layoutSize, leastOf as snapGridLeastOf, pageTree, sizeText as snapGridSizeText,
    sizeValue, type SnapGridDirectionValue, type SnapGridSizeValue,
} from "./layout/snap-grid/page-layout.js";
export { freshKey as snapGridFreshKey, type SnapGridNode } from "./layout/snap-grid/use-snap-grid-editing.js";
