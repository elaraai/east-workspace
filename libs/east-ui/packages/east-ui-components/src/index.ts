/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * East UI React - React components for rendering East UI types with Chakra UI.
 *
 * @packageDocumentation
 */

/* The self-hosted brand fonts live in a separate subpath
 * (`@elaraai/east-ui-components/fonts`) so app entry points opt in with a
 * single side-effect import — keeping the main `system` entry CSS-free so
 * Node test runners (which lack a CSS loader) can still import this
 * module transitively. See README / CLAUDE.md for the consumer pattern. */

// Canonical Elara Chakra v3 system — wrap your root in `<ChakraProvider value={system}>`.
export {
    system,
    tokens,
    semanticTokens,
    textStyles,
    layerStyles,
    globalCss,
    buttonRecipe,
    inputRecipe,
} from "./theme/index.js";

// Top-level component that renders any East UI component
export { EastChakraComponent, type EastChakraComponentProps } from "./component.js";

// Renderer-side primitives — shared chrome consumed by pattern renderers.
export { Pill, type PillProps, type PillSize } from "./primitives/index.js";

// Typography
export {
    toChakraText,
    EastChakraText,
    type TextValue,
    type EastChakraTextProps,
    Markdown,
    type MarkdownProps,
} from "./typography/index.js";

// Buttons
export {
    toChakraButton,
    EastChakraButton,
    type ButtonValue,
    type EastChakraButtonProps,
    toChakraIconButton,
    EastChakraIconButton,
    type IconButtonValue,
    type EastChakraIconButtonProps,
    EastChakraCopyButton,
    type CopyButtonValue,
    type EastChakraCopyButtonProps,
} from "./buttons/index.js";

// Layout
export {
    toChakraBox,
    EastChakraBox,
    type BoxValue,
    type EastChakraBoxProps,
    toChakraStack,
    EastChakraStack,
    type StackValue,
    type EastChakraStackProps,
    toChakraSeparator,
    EastChakraSeparator,
    type SeparatorValue,
    type EastChakraSeparatorProps,
    toChakraGrid,
    EastChakraGrid,
    type GridValue,
    type EastChakraGridProps,
    toChakraSplitter,
    EastChakraSplitter,
    type SplitterValue,
    type EastChakraSplitterProps,
    EastChakraSnapGrid,
    SnapGridTiles,
    type SnapGridValue,
    type SnapGridCellValue,
    type SnapGridLayoutCell,
    type SnapGridTilesProps,
    type SnapGridEditorCell,
    type SnapGridEditorEditing,
    type SnapGridEditorValue,
    type EastChakraSnapGridProps,
    // The Dock's pane as React — for a host renderer's own panes
    DockPane,
    type DockPaneProps,
    type DockRailMark,
    // The one frame of a builder-style component (#1125): the toolbar, the
    // banners, the panes either side of main, and the footer — and its panes
    // as the host's code opens them (#1585)
    BuilderFrame,
    placePanes,
    paneWidths,
    MIN_MAIN,
    MIN_SCRIM,
    NARROW_FRAME,
    type BuilderFrameProps,
    type BuilderFramePane,
    type BuilderFrameDock,
    type BuilderFramePanes,
    type PaneMode,
    type PanePlacement,
    type PanePlacements,
    type PaneWeight,
    type PaneWidths,
    // The SnapGrid's editing canvas and its words (#990)
    SnapGridEditor,
    type SnapGridEditorHandle,
    type SnapGridEditorProps,
    SnapGridMessagesProvider,
    snapGridMessages,
    type SnapGridMessages,
    type SnapGridMessagesProviderProps,
} from "./layout/index.js";

// Charts
export {
    EastChakraSparkline,
    type EastChakraSparklineProps,
    EastVisxChart,
    type EastVisxChartProps,
    // A click on a chart's mark, as its host is told it (#1671)
    type ChartMark,
    type ChartMarkHandler,
    // What a chart's host marks of its marks (#1673)
    type ChartMarkedTest,
    // How a host prints a chart's numbers where room is short (#1671)
    type ChartNumberText,
} from "./charts/index.js";

// Disclosure
export {
    EastChakraAccordion,
    EastChakraAccordionItem,
    toChakraAccordionRoot,
    toChakraAccordionItem,
    type AccordionValue,
    type AccordionItemValue,
    type EastChakraAccordionProps,
    type EastChakraAccordionItemProps,
    EastChakraCarousel,
    toChakraCarousel,
    type CarouselValue,
    type EastChakraCarouselProps,
    EastChakraTabs,
    EastChakraTabsTrigger,
    EastChakraTabsContent,
    toChakraTabsRoot,
    toChakraTabsTrigger,
    toChakraTabsContent,
    type TabsValue,
    type TabsItemValue,
    type EastChakraTabsProps,
    type EastChakraTabsItemProps,
    EastChakraStory,
    EastChakraStoryStep,
    EastChakraStoryProgress,
    type EastChakraStoryProps,
    type EastChakraStoryStepProps,
    type EastChakraStoryProgressProps,
} from "./disclosure/index.js";

// Collections
export {
    EastChakraDataList,
    toChakraDataListRoot,
    type DataListRootValue,
    type DataListItemValue,
    type EastChakraDataListProps,
    EastChakraTable,
    toChakraTableRoot,
    type TableRootValue,
    type TableColumnValue,
    type EastChakraTableProps,
    // A sort a viewer chose, as the Table's host is told it — a Studio records table sorts every row by it (#1671)
    type ColumnSort,
    // What a host that builds a Table in the browser gives it beside its value: a total row's cells, a cell's tone, a group's head (#1671)
    type TableCellValue,
    type TableCellTone,
    type TableTotalCell,
    type TableRowHead,
    // The Pagination and the Matrix, for a host that draws them over values it builds — a Studio tile's (#1671)
    EastChakraPagination,
    type PaginationValue,
    type EastChakraPaginationProps,
    EastChakraMatrix,
    type MatrixRootValue,
    type EastChakraMatrixProps,
    EastChakraTreeView,
    toChakraTreeViewRoot,
    type TreeViewRootValue,
    type TreeNodeValue,
    type EastChakraTreeViewProps,
    EastChakraLibrary,
    type LibraryValue,
    type LibraryItemValue,
    type LibraryEmpty,
    type LibraryCardActions,
    type LibraryCardExtras,
    type LibraryNarrowing,
    type LibraryGroupMark,
    type EastChakraLibraryProps,
    EastChakraMap,
    type MapValue,
    type MapAreaValue,
    type MapMarkerValue,
    type MapLineValue,
    type MapOverlayValue,
    type EastChakraMapProps,
    EastChakraBlend,
    type BlendValue,
    type BlendTargetValue,
    type BlendAllocationValue,
    type EastChakraBlendProps,
    // Key search over a collection's key order (#520; relocated here in #574)
    DatasetKeySearch,
    parseKeyInput,
    keyRangePredicates,
    type DatasetKeySearchProps,
    type DatasetKeyMatchRange,
    type DatasetKeyQuery,
    type KeySearchJump,
    type ParsedKeyInput,
} from "./collections/index.js";

// Navigation
export {
    EastChakraBreadcrumb,
    type BreadcrumbRootValue,
    type BreadcrumbItemValue,
    type EastChakraBreadcrumbProps,
    type EastChakraBreadcrumbItemProps,
} from "./navigation/index.js";

// Display
export {
    EastChakraIcon,
    toFontAwesomeIcon,
    type IconValue,
    type EastChakraIconProps,
    EastChakraBadge,
    toChakraBadge,
    type BadgeValue,
    type EastChakraBadgeProps,
    EastChakraTag,
    toChakraTag,
    type TagValue,
    type EastChakraTagProps,
    EastChakraAvatar,
    toChakraAvatar,
    type AvatarValue,
    type EastChakraAvatarProps,
    EastChakraStat,
    type StatValue,
    type EastChakraStatProps,
} from "./display/index.js";

// Forms
export {
    // Input
    EastChakraStringInput,
    EastChakraIntegerInput,
    EastChakraFloatInput,
    EastChakraDateTimeInput,
    toChakraStringInput,
    toChakraIntegerInput,
    toChakraFloatInput,
    toChakraDateTimeInput,
    type StringInputValue,
    type IntegerInputValue,
    type FloatInputValue,
    type DateTimeInputValue,
    type EastChakraStringInputProps,
    type EastChakraIntegerInputProps,
    type EastChakraFloatInputProps,
    type EastChakraDateTimeInputProps,
    type ChakraDateTimeInputProps,
    // Checkbox
    EastChakraCheckbox,
    toChakraCheckbox,
    type CheckboxValue,
    type EastChakraCheckboxProps,
    // Switch
    EastChakraSwitch,
    toChakraSwitch,
    type SwitchValue,
    type EastChakraSwitchProps,
    // Select
    EastChakraSelect,
    toChakraSelect,
    type SelectRootValue,
    type SelectItemValue,
    type EastChakraSelectProps,
    // Combobox
    EastChakraCombobox,
    toChakraCombobox,
    type ComboboxRootValue,
    type ComboboxItemValue,
    type EastChakraComboboxProps,
    // Slider
    EastChakraSlider,
    toChakraSlider,
    type SliderValue,
    type EastChakraSliderProps,
    // Field
    EastChakraField,
    toChakraField,
    type FieldValue,
    type EastChakraFieldProps,
    // Textarea
    EastChakraTextarea,
    toChakraTextarea,
    type TextareaValue,
    type EastChakraTextareaProps,
    // TagsInput
    EastChakraTagsInput,
    toChakraTagsInput,
    type TagsInputValue,
    type EastChakraTagsInputProps,
    // FileUpload
    EastChakraFileUpload,
    toChakraFileUpload,
    type FileUploadValue,
    type EastChakraFileUploadProps,
    // FieldForm — a builder inspector's typed form (#1147)
    FieldForm,
    fieldFormMessages,
    fieldBreaches,
    fieldBreachText,
    fieldBreachIssue,
    type FieldBreach,
    type FieldFormProps,
    type FieldOption,
    type FieldLineChoice,
    type FieldFormMessages,
    type FieldFormWords,
    // ClauseBuilder
    ClauseBuilder,
    ClauseChip,
    type ClauseBuilderProps,
    type ClauseChipProps,
    type ClauseFieldSpec,
    type ClauseOpSpec,
    type ClauseSubmitValue,
    type ClauseKind,
} from "./forms/index.js";

// Feedback
export {
    EastChakraProgress,
    toChakraProgress,
    type ProgressValue,
    type EastChakraProgressProps,
    EastChakraEmptyState,
    EmptyStateView,
    type EmptyStateValue,
    type EastChakraEmptyStateProps,
    type EmptyStateViewProps,
    EastChakraSkeleton,
    type SkeletonValue,
    type EastChakraSkeletonProps,
    EastChakraStatus,
    type StatusValue,
    type EastChakraStatusProps,
    EastChakraBanner,
    BannerView,
    type BannerValue,
    type BannerTone,
    type EastChakraBannerProps,
    type BannerViewProps,
} from "./feedback/index.js";

// Container
export {
    EastChakraCard,
    toChakraCard,
    type CardValue,
    type EastChakraCardProps,
} from "./container/index.js";

// Overlays
export {
    EastChakraTooltip,
    type TooltipValue,
    type EastChakraTooltipProps,
    EastChakraMenu,
    type MenuValue,
    type MenuItemValue,
    type EastChakraMenuProps,
    EastChakraPopover,
    type PopoverValue,
    type EastChakraPopoverProps,
    EastChakraHoverCard,
    type HoverCardValue,
    type EastChakraHoverCardProps,
    EastChakraDrawer,
    type DrawerValue,
    type EastChakraDrawerProps,
    EastChakraActionBar,
    type ActionBarValue,
    type ActionBarItemValue,
    type EastChakraActionBarProps,
    EastChakraToggleTip,
    type ToggleTipValue,
    type EastChakraToggleTipProps,
    // Programmatic overlay management
    OverlayManagerProvider,
    type OverlayManagerProviderProps,
    DrawerOpenImpl,
    OverlayImpl,
} from "./overlays/index.js";

// Drag & drop layer (the renderer half of the drag grammar contract), on
// dnd-kit (#608): pointer, touch and keyboard drags, announced.
export {
    DragLayerProvider,
    type DragLayerProviderProps,
    type DragLayerState,
    useDragLayer,
    useDragLayerOptional,
    useDragTarget,
    useDropCell,
    useDropSink,
    useDragSourceItem,
    useDragEventChip,
    useDragEventEdge,
    useDragMessages,
    dropEvent,
    type DragEventValue,
    type DragHandle,
    type DragPayload,
    type DropVeto,
    type DropCellOptions,
    type CellCoord,
    type DragKinds,
    type DragMeta,
    type DragReturns,
    type DragTargetConfig,
} from "./dnd/drag-layer.js";
// The drag layer's words (#608) — `<DragLayerProvider messages={…}>` overrides any subset.
export { dragMessages, type DragMessages } from "./dnd/messages.js";
// The assignment surfaces' words (#1263) — an assignment's chip state,
// as its accessible name says it; `<AssignmentMessagesProvider>` overrides any subset.
export {
    AssignmentMessagesProvider,
    assignmentMessages,
    type AssignmentMessages,
    type AssignmentMessagesProviderProps,
} from "./collections/shared/assignment-messages.js";

// Kept state: what the components keep in the browser for a reload — who it is
// kept for (a host sets it as someone signs in), its clearing (a sign-out), and
// the values storage could not keep.
export {
    setKeptScope, clearKept, onKeptFailure, keptReachable,
    type KeptFailure, type KeptFailureReason, type KeptWhere,
} from "./platform/kept.js";

// Hooks
export { usePersistedState, type PersistedStateResult } from "./hooks/usePersistedState.js";
export { useColorMode, applyColorMode, storedColorMode, type ColorMode } from "./hooks/useColorMode.js";
// The #809 data gates — a renderer memoizes with `equivalentFor`, and these keep
// its local state and derivations on DATA changes only.
export { useValueSync } from "./hooks/useValueSync.js";
export { useDataStable } from "./hooks/useDataStable.js";
// A textarea as tall as its text, its height alone set (east-workspace#1779) — for a sibling renderer package's own
// text boxes: the query's description.
export { useGrowWithText } from "./primitives/grow-with-text.js";

// Platform (State Management)
export {
    // State implementation (for compilation)
    StateImpl,
    StateRuntime,

    // Slice implementations (auto-register on import)
    SliceImpl, buildSliceHandle, DEFAULT_SLICE_STATE,
    SliceApplyImpl,

    // Clipboard implementation (auto-registers on import)
    ClipboardImpl,

    // Download implementation (auto-registers on import), and its file save for a host's own downloads
    DownloadImpl,
    downloadFile,

    // Share implementation (auto-registers on import)
    ShareImpl,

    // Store
    UIStore,
    createUIStore,
    type UIStoreInterface,
    type UIStoreOptions,
    PersistentUIStore,
    createPersistentUIStore,

    // React Provider and Hooks
    UIStoreProvider,
    type UIStoreProviderProps,
    useUIStore,
    useUIStoreSubscription,
    useUIState,
    useUIKey,
    useUIWrite,
    useUIBatch,

    // Components
    EastComponent,
    type EastComponentProps,
    EastFunction,
    type EastFunctionProps,
    EncodedEastFunction,
    type EncodedEastFunctionProps,
} from "./platform/index.js";

// A tracked evaluation — an East closure re-run when the State and Data keys it
// read change; for sibling renderer packages that call East functions themselves.
export { useTrackedEvaluation, type TrackedResult } from "./reactive/index.js";

// Reactive tracker registry
export {
    type ReactiveTracker,
    type ReactiveTrackerStore,
    registerReactiveTracker,
    subscribeTrackers,
    getReactiveTrackers,
    getTrackersVersion,
} from "./reactive/tracker.js";

// Platform implementation registry
export {
    registerPlatformImplementation,
    getRegisteredPlatformImplementations,
} from "./platform/registry.js";

// UI extension mechanism — register renderers for components declared via
// `EastUI.component(...)` in `@elaraai/east-ui`.
export {
    EastChakraExtension,
    implementUIComponent,
    getExtensionEntry,
    hasExtensionRenderer,
    clearExtensionRegistry,
    type EastChakraExtensionProps,
    type ExtensionRendererProps,
} from "./extension/index.js";

// Shared renderer helpers — for sibling renderer packages (e.g. e3-ui-components)
// that build their own extension components and need the same option-unwrap +
// tick-format primitives the in-package renderers use.
export { getSomeorUndefined } from "./utils.js";
export { formatTick, type TickFormatOpt } from "./typography/numeric/format-tick.js";
// One formatter for every component (#850) — numbers and dates in the app's
// locale, dates in UTC. The locale is react-aria's: wrap the app in
// `<I18nProvider locale="de-DE">` (re-exported here, so a host needs no
// react-aria dependency of its own); the browser's language stands in otherwise.
export {
    formatters,
    useFormatters,
    formatPattern,
    tickFormatOf,
    type Formatters,
    type ValueFormat,
} from "./format/index.js";
export { I18nProvider, type I18nProviderProps } from "@react-aria/i18n";

// Adaptive contract (#346) — container-width + pointer-capability hooks for
// this package's renderers and sibling renderer packages (e3-ui-components).
export {
    type ContainerBreakpoint,
    type ContainerBreakpointThresholds,
    useContainerBreakpoint,
    useContainerBelow,
    useContainerWidth,
    useCoarsePointer,
    useHoverCapable,
} from "./contracts/index.js";

export { SliceRailCluster, EastChakraSliceRail } from "./slice/rail";
export {
    EastChakraDeck,
    EastChakraDeckReadout,
    EastChakraDeckRows,
    EastChakraDeckNote,
    type EastChakraDeckProps,
    type DeckValue,
    type DeckItemValue,
    type DeckReadoutValue,
    type DeckRowsValue,
    type DeckNoteValue,
} from "./collections/deck";
export { EastChakraValueTree, type EastChakraValueTreeProps, type ValueTreeValue, type ValueTreeNodeValue, type ValueTreeStepValue, type ValueTreeLeafValue, type ValueTreePaging, type ValueTreePagedRow, type ValueTreeControls } from "./collections/value-tree";
export { LoadingIcon, type LoadingIconProps } from "./LoadingIcon.js";
export { useSliceReactivity, useSlicesReactivity } from "./slice/use-slice-reactivity";
// Reusable, handle-free Slice predicate-editor pieces — the Slice filter and
// cohort editors' own, for a host editing an Array<SlicePredicate> of its own.
export { SlicePredicateBuilder, type SlicePredicateBuilderProps, type SliceFieldValue } from "./slice/predicate-builder";
export { SliceEditPopover, type SliceEditPopoverProps, type SliceEditPopoverAnchor } from "./slice/edit";
export { formatPredicate, predicateParts, type PredicateValue } from "./slice/predicate-format";
export { EastChakraPickPanel, type PickPanelValue } from "./pick/panel/index.js";
// The one toolbar row every component lays its chrome in (#952), the first rank
// of the floor below its ladder (a rung an item gives only where the whole
// ladder leaves the row too wide), and a gallery's Grid · List switch — for
// sibling renderer packages (e3-ui-components) whose screens keep one toolbar
// over several galleries.
export { Toolbar, DEFAULT_RANK, FLOOR_RANK, type ToolbarItem, type ToolbarProps } from "./toolbar/index.js";
// A toolbar's folded chip (#1229): one chip whose menu holds what a row short
// of room folds into it — the SnapGrid editor's View, Studio's and the query
// builder's ⋯ — and the first rank a SnapGrid editor's host's own items fold at.
export { ChipMenu, type ChipMenuProps } from "./toolbar/chip-menu.js";
export { SNAP_GRID_HOST_RANK } from "./layout/snap-grid/editor-toolbar.js";
export type { SnapGridPhoneOptions, SnapGridPlacing } from "./layout/snap-grid/phone.js";
// A host's own sessions under the canvas's one history (#1673): what it joins, and the rows' ref they share.
export type { SnapGridEntryRef, SnapGridJoined, SnapGridJoinedSession } from "./layout/snap-grid/use-snap-grid-editing.js";
export { LibraryLayoutSwitch } from "./collections/library";
// The key search as one item of a builder's toolbar (#1193) — the box, folding
// to its icon — over a keyed paged source's `seek`, as the Plan and the Sheet
// have it, and a host's key for it, in either form (#1221).
export {
    useKeySearchToolbarItem, focusKeySearch, type KeySearchSource, type KeySearchToolbarOptions,
} from "./collections/key-search/toolbar-item.js";
// The editing session (#879) — for sibling renderer packages whose components
// edit through it themselves, as the query builder does (#935): the session and
// its React hook, a draft lifted from an entry, the history item for their one
// toolbar and its keys, heard anywhere in a builder's frame but a field typed
// into (#1185) — a key the builder acts on taken there, going no further
// (`takeKey`, #1398) — the banners a builder shows its error in instead (#1184), and
// the session's words — its error, too, in the surface's (#936). A builder
// whose entries live in several sources keeps a session per source and one
// history over them (#1194): the Plan's event kinds, the Calendar's. A session's
// drafts are kept through a reload of the tab where its builder says how its
// projection of an entry is typed (`wireType`): a ref's, `EntryRefType`. A
// new entry's key is its session's to make (`EditSession.mint`), by the rule
// its builder binds — the shared ones here (`keys.ts`) — and to make again
// where another write takes it (#1583). What a builder keeps of an entry by its
// id follows it through the session's history from a point of it
// (`EditSession.point`, `EditSession.follow`): an entry a gesture moved under
// another id says where it came from (`EntryUpdate.from`). A host whose own
// sessions join a collection's history keeps that history itself
// (`useKeptHistory`, #1673). A collection that shows a conflict where its steps do
// not say — a cell made from the part, at one day of several — says where in
// its own words (`HistoryBarProps.conflictPlace`, east-workspace#1915).
export {
    EditSession,
    EditHistory,
    EditingScope,
    useEditSession,
    useEditHistory,
    useKeptHistory,
    historyKeyOf,
    EntryRefType,
    drawnFromKeys,
    madeFromKeys,
    nextIntegerKeys,
    onceKeys,
    pastKeys,
    placeholderKeys,
    randomKeys,
    liftDraft,
    historyToolbarItem,
    historyShortcut,
    typedInto,
    takeKey,
    composingKey,
    SessionBanners,
    useConflictsOpener,
    editingMessages,
    sessionErrorText,
    type BatchReadiness,
    type ConflictPlaceOf,
    type ConflictPlaceWords,
    type DraftedEntry,
    type EditHistoryJoined,
    type EditHistoryOptions,
    type EditHistoryPaged,
    type EditHistoryPart,
    type EditHistorySource,
    type EditHistoryState,
    type EditIssue,
    type EditingMessages,
    type EditingValue,
    type EditingWords,
    type EditPoint,
    type EditSessionBinding,
    type EditSessionOptions,
    type EntryKeys,
    type EntryUpdate,
    type EntryVersion,
    type KnownKeys,
    type HeldRows,
    type HistoryAction,
    type HistoryBarProps,
    type LandedEntry,
    type Origin,
    type Placement,
    type SessionBannersProps,
    type SessionDrafts,
    type TakenKey,
    type ComposedKeyPress,
} from "./editing/index.js";
// The Optimise run's shared parts (#1409) — for the sibling renderer packages
// whose builders take the app's optimiser: the Elara eye and its button, the
// eye's toolbar item before the history item, and its entry in a builder's
// View where the row's floor folds it (ruled 27 Oct 2026, "Into the View
// menu"), the banner the result lands with, the legend's `Elara change`, the
// footer line's words while the call is out, and the words table.
export {
    ElaraEye,
    ELARA_EYE_DOTS,
    OptimiseButton,
    OPTIMISE_BLINK_MS,
    optimiseToolbarItem,
    OptimiseMenuButton,
    type OptimiseChoice,
    type OptimiseMenuButtonProps,
    type OptimiseToolbarMenu,
    OPTIMISE_RANK,
    OptimiseEntry,
    OptimiseBanner,
    OPTIMISE_BANNER_COLLAPSE_MS,
    OptimiseLegendItem,
    optimiseRunningLine,
    optimiseStoppedLine,
    optimiseSeconds,
    optimiseMessages,
    useLanding,
    useLandingStyles,
    cascadeDelays,
    cascadeOrder,
    cascadeStep,
    OPTIMISE_CASCADE_MS,
    OPTIMISE_CASCADE_STEP_MS,
    OPTIMISE_COLUMN_PX,
    OPTIMISE_FLARE_MS,
    OPTIMISE_GLOW_FADE_MS,
    OPTIMISE_HIGHLIGHT_MS,
    OPTIMISE_TOTALS_DELAY_MS,
    type CascadeBox,
    type Landing,
    type LandingAttributes,
    type LandingStage,
    type LandingStyles,
    type ElaraEyeProps,
    type ElaraEyeSize,
    type OptimiseButtonProps,
    type OptimiseButtonSize,
    type OptimiseEntryProps,
    type OptimiseBannerProps,
    type OptimiseOutcome,
    type OptimiseLegendItemProps,
    type OptimiseMessages,
} from "./optimise/index.js";
