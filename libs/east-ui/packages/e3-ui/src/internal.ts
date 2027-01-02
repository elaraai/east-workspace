/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Internal exports — the `Plan` / `Sheet` / `Flowchart` / `Schematic` /
 * `Ontology` **factories** (`Plan.Payload(…)`, `Sheet.Payload(…)`,
 * `Flowchart.Payload(…)`, `Schematic.Payload(…)`, `Ontology.Root(…)`,
 * `Ontology.Component`) plus `Data`, the manifest type and derivation, and types.
 *
 * @remarks
 * The public `@elaraai/e3-ui` entry exports JSX **tags** (and `ui()`, which
 * pulls in Node-only `@elaraai/e3`). This entry is e3-free and is what the
 * renderer (`e3-ui-components`) and the in-repo specs import — they build /
 * inspect IR directly via the factories and the `*.Component` carriers.
 *
 * @internal
 * @packageDocumentation
 */

export { ColoringCategoryType, ColoringRangeType, ColoringType, ITEM_COLORS, ItemColorsType } from './color/types.js';
export {
    Data,
    DataBindModeType,
    type DataBindModeLiteral,
    DiffBindingType,
    type BoundValue,
    DataBindHandleType,
    type DataBindOptions,
    bindPlatformFn,
    DataBindPrimitives,
    DataPagedHandleType,
    type PagedValue,
    type IndexWindowType,
    type BindPagedIndexOptions,
    bindPagedPlatformFn,
    bindPagedPinnedPlatformFn,
    DataPagedPrimitives,
} from './bind/data.js';
export {
    bindIndexedPagedPlatformFn, DataIndexedPrimitives, NestedPartType,
    type BindPagedIndexesOptions, type CollectionMarker, type IndexedPagedValue, type NestedMarker, type NestedPart,
} from './bind/data-indexed.js';
export {
    Func,
    FuncStatusType,
    FuncErrorType,
    FuncDraftType,
    FuncDraftedType,
    FuncBindingType,
    FuncBindHandleType,
    FuncBindDraftsHandleType,
    type BoundFunc,
    type BoundDraftsFunc,
    funcBindPlatformFn,
    FuncBindPrimitives,
} from './bind/func.js';
export {
    RecordMutateStatusType,
    RecordErrorType,
    RecordBindingSourceType,
    type RecordBindingSource,
    RecordSourceTagType,
    type RecordSourceTag,
    RecordSourceTagsType,
    type RecordSourceTags,
    type RecordSourceTagInput,
    type RecordBindOptions,
    RecordBindingType,
    RecordBindHandleType,
    RecordOutcomeType,
    RecordSaveTypeFor,
    RecordToDraftResultType,
    type BoundRecord,
    type RecordApplyOptions,
    type RecordApplyInsideOptions,
    type RecordKeyField,
    type RecordKeyFieldMode,
    type ResolvedSolutionSource,
    recordBindPlatformFn,
    recordBindTaggedPlatformFn,
    RecordBindPrimitives,
    recordSourcesOf,
    recordExternalSourcesOf,
    resolvedSolutionSource,
    externalLockMessage,
    externalSourceOf,
    externalLockReasonOf,
} from './bind/record.js';
// The Record: `<Record>` with its namespace, the payload the renderer takes
// through the `Record` carrier, and the types a Record is written with.
// `Record` here is the internal namespace — the public one, `Record.Payload`
// and `Record.Component`.
export {
    RecordInternal as Record,
    RecordTag,
    RecordComponent,
    RecordPayloadType,
    createRecordPayload,
    type RecordNamespace,
    type RecordInternalNamespace,
    type RecordTagType,
    type RecordColumnSpec,
    type RecordColumnGroupInput,
    type RecordHoldInput,
    type RecordNounInput,
    type RecordCommon,
    type RecordTickOptions,
} from './record/index.js';
export { DataManifestType, type DataManifest } from './utils/manifest.js';
export { deriveManifest, deriveUiAccess, UiAccessType, type UiAccess } from './utils/derive.js';
export { orderedRowSource } from './utils/ordered-source.js';
// A builder's narrowing (#1340): the one check of its `slice` every builder's tag makes, of a tab's `source`, and of a templates list's.
export { recordSources, sliceSourceNames, tabSource, templatesSource, type RecordSources, type RecordSourcesSpec } from './utils/record-sources.js';
// A kind over the app's own record (#1386, #1500): what the Schematic's kinds and the Flowchart's share — its reads, its
// accessors and its record's side, each at the record's key type, its keys on the wire as their text (#1549).
export {
    KindSideFields, accessorRole, kindBinding, kindWholeRows, readOf, recordSide, rowsReadOf, storedRows,
    type KindAccessor, type KindBinding, type KindBindingWords, type KindRowKeys, type KindRowsRead, type RecordSide,
} from './utils/record-kind.js';
// The `optimise` binding's check every builder's tag makes (#1409): `Func.bind` of a function from the builder's request to its answer;
// and what an answer does to a record, key by key, which every builder lands it through (#1622).
export {
    OptimisePeriodType, OptimiseSliceType, optimiseBinding, optimiseChangesFor, optimisedRecordType, type OptimiseContract, type OptimiseHandle,
} from './utils/optimise.js';
// Items of the app's own in a builder's toolbar (east-workspace#1844): what every builder's `toolbarItems` lists, the one
// type every builder's payload carries them as, and the check each builder's tag makes of them.
export {
    Toolbar, ToolbarItemType, ToolbarItemsType, ToolbarOptionType, ToolbarSideType, toolbarItemsOf,
    type ToolbarButtonOptions, type ToolbarComponentOptions, type ToolbarItemDeclaration, type ToolbarItemPlace, type ToolbarSegmentOptions,
} from './utils/toolbar-items.js';

// Colour by (east-workspace#2172): what a builder's `color` lists by name, as the public entry has it.
export {
    Color, type ColorAccessor, type ColorCategoryOptions, type ColorCondition, type ColorInput, type ColorNamespace, type ColorOptions, type ColorRangeOptions,
    type Coloring,
} from './color/helpers.js';

// The Studio (#787): its components' factories and carriers, the payloads the
// renderers take, and the East the renderers call. `Studio` here is the
// internal namespace — the public one, and the page functions.
export {
    StudioInternal as Studio,
    StudioComponentType,
    StudioFrameType,
    StudioCellChangeType,
    StudioCellType,
    StudioChangeType,
    StudioEntryKindType,
    StudioEntryType,
    StudioKeyType,
    StudioLiveType,
    StudioPageType,
    StudioPagesHandleType,
    StudioPagesType,
    StudioStatusType,
    StudioVersionType,
    saveCells,
    // The writes over one entry as its surface read it by key (#1892), and a page's and a template's delete (#1895).
    StudioEntryReadType,
    StudioPagesWriteType,
    deleteEntry,
    newTemplate,
    publishEntry,
    revertEntry,
    saveCellsAt,
    saveFiltersAt,
    // An entry built, and the pages record's value a solution ships (#1759).
    studioEntry,
    studioPagesValue,
    // A page's rows and columns that nest (#1962): a seed's groups, and a page's placements that are not groups.
    studioAcross,
    studioDown,
    placements,
    type StudioGroupSize,
    type StudioPageInput,
    type StudioTemplateInput,
    type StudioCellInput,
    type StudioLayoutInput,
    type StudioLiveInput,
    // A page's starting filters (#1673): what every reader's filters of it start as, and the builder's Apply of them.
    StudioPageFilterType,
    StudioPageFilterChangesType,
    saveFilters,
    type StudioNamespace,
    type StudioInternalNamespace,
    type StudioTypes,
    type StudioComponentMeta,
    type StudioFrameLiteral,
    type StudioPagesHandle,
    type StudioPageOptions,
    type StudioVersionLiteral,
    type StudioBuilderOptions,
    type StudioLibraryOptions,
    StudioPageComponent,
    StudioPagePayloadType,
    StudioBuilderComponent,
    StudioBuilderPayloadType,
    StudioLibraryComponent,
    StudioLibraryPayloadType,
    // The page library in place (#1893): what its frame shows, and what the page and the builder it shows read.
    StudioLibraryInPlaceType,
    StudioShowsType,
    type StudioLibraryInPlaceOptions,
    layoutSummary,
    nameWriteRefusal,
    builderKeys,
    componentNames,
    dataName,
    readNames,
    paletteCards,
    palettePages,
    PaletteCardType,
    PalettePageType,
    canvasTiles,
    componentFrames,
    contentFramed,
    contentTile,
    CanvasTileType,
    StudioSaveTemplatePayloadType,
    inspectorSelection,
    InspectorContentType,
    InspectorLayoutType,
    InspectorSelectionType,
    StudioInspectorPayloadType,
    // What a placement holds, in types and in words; the sources a surface lists; and the pages record's migrations (#1669).
    StudioContentType,
    StudioVisualType,
    StudioViewType,
    StudioTextType,
    StudioStackType,
    StudioLegendType,
    StudioPieLegendType,
    // A deck's status colours (#1879): what its Statuses option edits.
    StudioDeckStatusType,
    // A value's format as its menu offers it (#1672).
    StudioFormatChoiceType,
    choiceFormat,
    editedFormatChoice,
    formatChoice,
    isCurrencyCode,
    type StudioFormatChoice,
    // A combo chart's series, and how its menu edits a series' look and split (#1873).
    EMPTY_SERIES_STYLE,
    SERIES_COLOR_TOKENS,
    StudioColorChoiceType,
    StudioComboChartType,
    StudioCurveChoiceType,
    StudioDashChoiceType,
    StudioDashType,
    StudioSeriesMarkType,
    StudioSeriesSplitType,
    StudioSeriesStyleFormType,
    StudioSeriesStyleType,
    StudioSeriesType,
    bandHighValue,
    choiceColor,
    choiceCurve,
    choiceDash,
    colorChoice,
    curveChoice,
    dashChoice,
    editedSeriesStyle,
    isEmptySeriesStyle,
    seriesStyleFields,
    seriesStyleForm,
    withSeriesSplit,
    withSplitValueStyle,
    type StudioColorChoice,
    type StudioCurveChoice,
    type StudioDashChoice,
    type StudioDashLiteral,
    type StudioSeries,
    type StudioSeriesMarkLiteral,
    type StudioSeriesStyle,
    type StudioSeriesStyleForm,
    type StudioStyleField,
    StudioClickType,
    StudioSourceType,
    StudioFieldType,
    // A page's filters (#1673): a jq condition every visual of one source reads through.
    StudioFilterType,
    StudioFiltersType,
    studioFiltersKey,
    // A page's selections (#1673): the groups clicked on each placement whose click selects.
    StudioPickType,
    StudioClickedType,
    StudioSelectionsType,
    studioSelectionsKey,
    // Alerts (#1674): the record, its writes, a check's firing, the bell for a host's bar, and the alert a page was opened for.
    StudioAlertChangesType,
    StudioAlertCheckType,
    StudioAlertFiringType,
    StudioAlertStepType,
    StudioAlertType,
    StudioAlertsHandleType,
    StudioAlertsPatchType,
    StudioAlertsType,
    StudioAlertBellComponent,
    StudioAlertBellPayloadType,
    alertFiring,
    deleteAlertsOf,
    saveAlerts,
    studioAlertOpenedKey,
    type StudioAlertsHandle,
    contentChange,
    contentWords,
    textParagraphs,
    viewIcon,
    viewWords,
    visualWords,
    sourceName,
    sourceNames,
    // A source's rows, which the surface's check and a visual's printer both read (#1670).
    sourceRowsOf,
    type StudioSourceRows,
    studioSources,
    StudioEntryV1Type,
    StudioEntryV2Type,
    StudioEntryV3Type,
    // The charts' axes (#1960): what an author sets of each, and the step that gives a stored chart its axes.
    StudioEntryV4Type,
    StudioAxisSpanType,
    StudioAxisType,
    StudioAxisZeroType,
    StudioRightAxisType,
    type StudioAxis,
    type StudioAxisOptions,
    type StudioAxisSpan,
    type StudioAxisSpanOptions,
    type StudioRightAxis,
    cellContent,
    chartAxes,
    entryFields,
    entryPublished,
    PublishChangeType,
    PublishStandingType,
    PublishSummaryType,
    StudioPublishPayloadType,
    publishSummary,
    publishRefusal,
    // The Configure tab's rules (#1672): each kind's editor, a placed field's pill, a change of kind, a well read and
    // written, and what an edit changed from what is saved.
    StudioKindEditorType,
    StudioKindOptionType,
    StudioKindType,
    StudioPillType,
    StudioViewEditorType,
    StudioWellHoldsType,
    StudioWellType,
    changedParts,
    emptyView,
    fieldFits,
    fieldGroup,
    fieldMeasures,
    kindEditor,
    kindOfView,
    kindStruct,
    mostUsedSource,
    movedInWell,
    optionSpecs,
    pillFields,
    placedFields,
    placedInWell,
    placedPill,
    removedFromWell,
    replacedInWell,
    savedKindFields,
    studioEditors,
    switchedView,
    wellMost,
    wellPills,
    withKindField,
    withWellPills,
    type StudioKind,
    type StudioKindEditor,
    type StudioKindLiteral,
    type StudioPill,
    type StudioViewEditor,
    type StudioWell,
} from './studio/index.js';
// A page's rows laid out as rows and columns that nest (#1962): the conversion, the step that carries an entry to it and
// the entry it leaves.
export { StudioEntryV5Type, entryLayout, layoutCells } from './studio/migrations.js';

// The query builder and the query library (#875): their factories and
// carriers, the payloads the renderers take, the East they call, and the types
// the step functions take. `Query` here is the internal namespace — the public
// one, and the saved queries' East.
export {
    QueryInternal as Query,
    QueryAggregateFunctionType,
    QueryAggregateType,
    QueryBuilder,
    QueryBuilderComponent,
    QueryBuilderPayloadType,
    QueryLibrary,
    QueryLibraryComponent,
    QueryLibraryPayloadType,
    // The query library in place (#1897): what its frame shows, what the builder it shows is given, and the record's write.
    QueryLibraryEditType,
    QueryLibraryInPlaceType,
    QueryShowsType,
    QueriesWriteType,
    deleteQuery,
    type QueryLibraryInPlaceOptions,
    QueryComparisonType,
    QueryConditionType,
    QueryDatePartType,
    QueryGroupByType,
    QueryInputType,
    QueryMatchType,
    QueryOpenType,
    QueryPickFieldType,
    QueryResultType,
    QueryRootBoundType,
    QueryRootEntryType,
    QuerySortDirectionType,
    QueryStepInputType,
    QueryStepType,
    QueryStepValueType,
    QueryStepsType,
    QueriesHandleType,
    SavedQueriesPatchType,
    SavedQueriesType,
    SavedQueryType,
    queryKeys,
    rootBound,
    saveQuery,
    savedQueriesValue,
    type QueriesHandle,
    type QueryBuilderOptions,
    type QueryInternalNamespace,
    type QueryLibraryOptions,
    type QueryNamespace,
    type QueryTypes,
    type SavedQueryInput,
} from './query/index.js';
export { DataSourceType, dataSources, type BoundSource } from './bind/sources.js';

// The Plan (#1177, #1191): `<Plan>` with its namespace, the payload the
// renderer takes through the `Plan` carrier, the canvas's root, its editing
// wire, and the types a Plan is written with. `Plan` here is the internal
// namespace — the public one, `Plan.Payload`, `Plan.Root` and
// `Plan.Component`.
export {
    PlanInternal as Plan,
    PlanTag,
    PlanComponent,
    PlanPayloadType,
    PlanSettingsType,
    PlanCanConnectType,
    PlanCanDropType,
    PlanCandidateType,
    PlanConnectCandidateType,
    PlanItemRefType,
    PlanLinkEndsType,
    PlanLinkEntryType,
    PlanLinkKindType,
    PlanLinkRolesType,
    createPlanPayload,
    createPlanRoot,
    buildPlanRoot,
    planKeys,
    createOver,
    createEventRef,
    eventRefKind,
    type PlanTagType,
    type PlanProps,
    type PlanRowsItem,
    type PlanOverRows,
    type PlanCanvasOptions,
    PlanRootType,
    PlanEditingType,
    PlanWriteRequestType,
    PlanReadyEntryType,
    PLAN_PAGE_SIZE,
    type PlanNamespace,
    type PlanInternalNamespace,
    type PlanConfig,
    type PlanRowBaseInput,
    type PlanSpanInput,
    type PlanBucketsInput,
    type PlanChartInput,
    type PlanHeatInput,
    type PlanTableInput,
    type PlanCardsInput,
    type PlanEventsInput,
    type PlanGroupInput,
    type PlanRunInput,
    type PlanDecisionInput,
    type PlanPortInput,
    type PlanBucketEventInput,
    type PlanCellMarkerInput,
    type PlanChipInput,
    type PlanEventMarkInput,
    type PlanSegmentInput,
    type PlanBarStageInput,
    type PlanBarBoundInput,
    type PlanBarCellsOptions,
    type PlanTableSeriesInput,
    type PlanExpandInput,
    type PlanLinkInput,
    type PlanIconInput,
    type PlanLayerChannels,
    type PlanBandPairInput,
    type PlanChartLayerInput,
    type PlanChartAxisInput,
    type PlanHeatCellsOptions,
    type PlanEditingConfig,
    type PlanBindHandle,
    type PlanItemsEdit,
    type PlanRowsInput,
    type PlanRowsValue,
    type PlanSeriesArm,
    type PlanSeriesValue,
    type PlanSeriesInput,
    type PlanSeriesIdentity,
    type PlanEntryExpr,
    type PlanAccessor,
    type PlanChildren,
    type PlanChildrenInput,
    type PlanSeriesRowConfig,
    type PlanSpanSeriesConfig,
    type PlanHeatSeriesConfig,
    type PlanTableSeriesOfConfig,
    type PlanBucketsSeriesConfig,
    type PlanCardsSeriesConfig,
    type PlanEventsSeriesConfig,
    type PlanChartSeriesConfig,
    type PlanGroupSeriesConfig,
    type PlanSectionSeriesConfig,
    type PlanViewsSeriesConfig,
    type PlanResourcesSeriesConfig,
    type PlanTreeSeriesConfig,
    type PlanTreeParentField,
    type PlanTreeIdType,
    type PlanTreeStepConfig,
    type PlanTreeStepReturn,
    type PlanTreeHierarchyLevelConfig,
    type PlanTreeFacetConfig,
    type PlanTreeLandingChildConfig,
    type PlanLanding,
    type PlanKindsCase,
    type PlanKindsCaseOptions,
    type PlanKindsCases,
    type PlanCaseAccessor,
    type PlanVariantField,
    type PlanVariantCases,
    type PlanKeyVariantCases,
    type PlanKeyCaseTag,
    type PlanEditOf,
    type PlanSpanReads,
    type PlanHeatReads,
    type PlanTableReads,
    type PlanChildrenReads,
    PlanReadsBrand,
    PlanUseBrand,
    type PlanCollectionField,
    type PlanItemsField,
    type PlanValuesField,
    type PlanChildField,
    type PlanTreeField,
    type PlanCollectionItem,
    type PlanCollectionKey,
    type PlanItemTimeField,
    type PlanItemTimes,
    type PlanKindOfTimes,
    type PlanKindOfKey,
    type PlanItems,
    type PlanValues,
    type PlanItemsInput,
    type PlanValuesInput,
    type PlanValuesUse,
    type PlanValuesEdit,
    type PlanRunLook,
    type PlanDecisionLook,
    type PlanPortLook,
    type PlanBucketEventLook,
    type PlanCellMarkerLook,
    type PlanChipLook,
    type PlanEventMarkLook,
    type PlanHeatCellLook,
    type PlanWeightCellLook,
    type PlanSegmentCellLook,
    type PlanBarCellLook,
    type PlanTableCellLook,
    type PlanChartPointLook,
    type PlanChartBandLook,
    type PlanNestedItemsOf,
    type PlanNestedIndexOf,
    type PlanNestedCollection,
    type PlanNestedCollections,
    type PlanRowsNestedOf,
    type PlanNestedRefusals,
    type PlanNestedChecked,
} from './plan/index.js';
// How a Plan's event kinds' events join its rows (#1192, #1541): the seam its
// payload carries, made inside the payload's assembly, the series they land on,
// the drafts it reads, by kind, and what a reader read of a kind by its series
// index's cells, and the resources' shading past the budget (#1039) — and the
// key a row beneath a resource is filed under, by which a reader of the events
// placed finds the row a list is for (#1712).
export {
    createEventSeam, eventDrawsOf, landingsOnWire, planChildRowKey, PlanEventDraftsType, PlanEventPlacedType, PlanEventReadsType,
    PlanEventSeamType, PlanEventShadeType, PlanEventShadingType, PlanLandingType,
} from './plan/event-rows.js';
// What a Plan over paged rows reads of their nested series index (#1438): the
// seam on its root, what each series reads of the index, the rows' shading
// past the cap and the functions that put it in place — the rows of a window a
// reader asks to have made again, and the folds and the walk a window's rows
// are made a level at a time by (#1847), each series beneath the top as the walk
// makes it, and an entry's rows cut to new folds by the walk's rule.
export {
    PlanFoldsType, PlanNestedLevelType, PlanNestedShadeType, PlanNestedShadingType, PlanNestedType, PlanNestedUseType, PlanRefillType, PlanWalkType, planNestedShaded,
    planNestedShadedRows,
} from './plan/nested-read.js';
export { planNestedCut, type PlanCutReason, type PlanCutRow, type PlanNestedCut } from './plan/nested-cut.js';
// Parent-keyed flat-node deep tree (`Plan.series.tree`): wire seam and node output types for `PlanTreeDriver`.
export {
    PLAN_TREE_LANE_PAGE_SIZE,
    PlanTreeFacetType,
    PlanTreeHierarchyLevelType,
    PlanTreeNodeOutputType,
    PlanTreeSeamType,
} from './plan/tree-read.js';
// A canvas's series as the functions its rows are made by (#1541, #1438, #1847): every row of a collection by their
// emitters, and by their one walk every row, the rows a refill names or the rows under the page's folds, what is hidden
// left out of each.
export { PlanHiddenType, seriesApplyFn, seriesWalkFn } from './plan/series.js';
// A Save's patch over rows read beside their nested series index, restated by key (#1438), and the index a binding's
// nested part declares.
export { planNestedRestatement } from './plan/nested-patch.js';
export { nestedPartOf, planNestedIndex } from './plan/nested-checks.js';
// The Plan's library pane on the wire (#1195): its tabs, an author's tab's
// cards, the Series tab's lines and what hiding each hides, and the ids a
// viewer's hidden set holds.
export {
    PlanAuthorTabType,
    PlanLibraryCardType,
    PlanLibraryHidesType,
    PlanLibraryRowsItemType,
    PlanLibrarySeriesType,
    PlanLibraryTabType,
    PlanTabCreateType,
    planHideId,
    type PlanLibraryTab,
    type PlanLibraryTabConfig,
    type PlanTabCreateConfig,
} from './plan/library.js';

// The Sheet (#1179, #1216): `<Sheet>` with its namespace, the payload the
// renderer takes through the `Sheet` carrier, the grid's root, its editing
// wire, and the types a sheet is written with. `Sheet` here is the internal
// namespace — the public one, `Sheet.Payload`, `Sheet.Root` and
// `Sheet.Component`.
export {
    SheetInternal as Sheet,
    type SheetNamespace,
    type SheetInternalNamespace,
    type SheetOptions,
    type SheetGroupedOptions,
    type SheetEntriesOptions,
    type SheetReadyInput,
    type SheetSuggestInput,
    type SheetProposerInput,
    type SheetStringField,
    type SheetBindHandle,
    type SheetColumn,
    type SheetColumnSpec,
    type SheetFieldKey,
    type SheetMemberArrayField,
    type SheetFillInput,
    type SheetOptionsInput,
    type SheetColumnBaseConfig,
    type SheetValueConfig,
    type SheetTextConfig,
    type SheetDateConfig,
    type SheetQuantityConfig,
    type SheetIntegerConfig,
    type SheetLookupConfig,
    type SheetReferenceConfig,
    type SheetEnumConfig,
    type SheetMemberKindInput,
    type SheetMultipleInput,
    type SheetSetConfig,
    type SheetSidesInput,
    type SheetLinkConfig,
    type SheetStampedConfig,
    type SheetCustomConfig,
    type SheetVariantCaseOf,
    type SheetVariantCaseBase,
    type SheetVariantCase,
    type SheetVariantConfig,
    type SheetCalculatedValueType,
    type SheetCalculatedFieldItem,
    type SheetCalculatedNoteItem,
    type SheetCalculatedReadonlyItem,
    type SheetCalculatedItem,
    type SheetCalculatedFieldsOf,
    type SheetCalculatedInputStructOf,
    type SheetCalculatedReturn,
    type SheetCalculatedFormula,
    type SheetCalculatedInitial,
    type SheetCalculatedPrint,
    type SheetCalculatedOverride,
    type SheetCalculatedConfig,
    type SheetCalculatedNamespace,
    type RecordTitleConfig,
    type RecordPersonConfig,
    type RecordBooleanConfig,
    type RecordToggleConfig,
    type RecordCycleConfig,
    type RecordAgeConfig,
    type RecordAuditConfig,
    type RecordAgeColumn,
    type RecordButtonConfig,
    type RecordButtonColumn,
    RECORD_COLUMN_KINDS,
    type SheetRegisterValue,
    type SheetMembersConfig,
    type SheetDriverConfig,
    type SheetDriverValue,
    type SheetArityInput,
    type SheetCheckInput,
    type SheetExistsCheck,
    type SheetLocksInput,
} from './sheet/index.js';
export * from './sheet/types.js';
export * from './sheet/transactions.js';
export * from './sheet/drafts.js';
export * from './sheet/editing-types.js';
// A record's rows and the Apply back to it (#1182), the grid's root e3-ui's
// own factories build over them, and the sheet's payload, carrier, templates,
// library and inspector pane on the wire, and its shared keys (#1183, #1186,
// #1188, #1216).
export { recordRows, type SheetRecordEntry, type SheetRecordRows, type SheetRecordRowsOptions } from './sheet/record.js';
export { createSheetRoot, createSheetRootWith, createSheetBuild, type SheetBuild, type SheetInternalOptions } from './sheet/root.js';
export {
    SheetComponent,
    SheetPayloadType,
    SheetInspectorType,
    SheetInspectorPaneType,
    SheetHistoryType,
    buildInspector,
    buildInspectorPane,
    createSheetPayload,
    sheetKeys,
    type SheetTagType,
    type SheetRecordHandle,
    type SheetEntryRows,
    type SheetLooseEntryRows,
    type SheetEntriesField,
    type SheetCommon,
} from './sheet/sheet.js';
export {
    SheetTemplateWireType, buildTemplates, isSheetTemplates, sheetTemplates,
    type SheetTemplates, type SheetTemplatesConfig, type SheetTemplatesList, type SheetTemplatesProp,
} from './sheet/templates.js';
export {
    SheetLibraryCardType,
    SheetLibraryDropType,
    SheetLibraryTabType,
    buildLibrary,
    librarySources,
    type SheetLibraryTab,
    type SheetLibraryTabConfig,
} from './sheet/library.js';
export { SheetFieldType, SheetFormType, SheetFormsType, buildForms } from './sheet/fields.js';
// The optimiser's request and answer over the rows a sheet saves (#1409, #1622), and the check of the sheet's `optimise`.
export {
    SheetOptimiseBindingType, SheetOptimiseRequestTypeFor, SheetOptimiseResultTypeFor, sheetOptimiseBinding,
    type SheetEntryOptimiseRequestType, type SheetOptimiseOptions, type SheetOptimiseRequestType, type SheetOptimiseResultType,
} from './sheet/optimise.js';
// The Flowchart (#1498): `<Flowchart>` with its namespace, the payload the
// renderer takes through the `Flowchart` carrier — its kinds over the app's
// records, each closed behind East functions over bytes, its library's tabs,
// its rail and each source's shown keys — its shared keys, and the types a
// Flowchart is written with. `Flowchart` here is the internal namespace — the
// public one, `Flowchart.Payload`, `Flowchart.Component` and the payload's
// types.
export {
    FlowchartInternal as Flowchart,
    FlowchartTag,
    FlowchartComponent,
    FlowchartPayloadType,
    FlowchartCanvasType,
    FlowchartKindTabWireType,
    FlowchartLibraryCardType,
    FlowchartLibraryFactories,
    FlowchartLibraryTabType,
    FLOWCHART_DEF,
    FLOWCHART_DETAILS,
    FLOWCHART_TEMPLATES,
    FlowchartDetailsBrand,
    FlowchartReadBrand,
    buildCanvas,
    buildFlowchartLibrary,
    checkedFlowchartTemplates,
    createFlowchartPayload,
    flowchartDecisions,
    flowchartDetails,
    flowchartFigure,
    flowchartHistogram,
    flowchartKeys,
    flowchartLanes,
    flowchartList,
    flowchartStates,
    flowchartTabSources,
    flowchartTags,
    flowchartTemplates,
    flowchartTransitions,
    isFlowchartDetails,
    isFlowchartKind,
    isFlowchartTemplates,
    libraryLanes,
    libraryStates,
    libraryTab,
    libraryTransitions,
    type FlowchartTagType,
    type FlowchartNamespace,
    type FlowchartInternalNamespace,
    type FlowchartTypes,
    type FlowchartProps,
    type FlowchartCanvasOptions,
    type FlowchartFreshnessInput,
    type FlowchartOrientationLiteral,
    type FlowchartBinding,
    type FlowchartWholeBinding,
    type FlowchartTextField,
    type FlowchartKeyField,
    type FlowchartKeysField,
    type FlowchartOrderField,
    type FlowchartValuesOf,
    type FlowchartKindDeclaration,
    type FlowchartKindSort,
    type FlowchartStates,
    type FlowchartStatesSpec,
    type FlowchartTransitions,
    type FlowchartTransitionsSpec,
    type FlowchartLanes,
    type FlowchartLanesSpec,
    type FlowchartDecisions,
    type FlowchartDecisionsSpec,
    type FlowchartTemplates,
    type FlowchartTemplatesSpec,
    type FlowchartDetails,
    type FlowchartDetailsSpec,
    type FlowchartTransitionDetailsSpec,
    type FlowchartDetailsBinding,
    type FlowchartRead,
    type FlowchartReadKind,
    type FlowchartShow,
    type FlowchartLabelDraws,
    type FlowchartLegendOnCanvas,
    type FlowchartFigureField,
    type FlowchartHistogramField,
    type FlowchartListField,
    type FlowchartTagsField,
    type FlowchartListItem,
    type FlowchartHistogramOptions,
    type FlowchartDurationUnit,
    type FlowchartBarScale,
    type FlowchartTick,
    type FlowchartTagColor,
    type FlowchartAuthorTab,
    type FlowchartCardKind,
    type FlowchartKindTab,
    type FlowchartKindTabOptions,
    type FlowchartLibrary,
    type FlowchartLibraryContext,
    type FlowchartLibraryKind,
    type FlowchartLibraryRows,
    type FlowchartLibraryTab,
    type FlowchartTabConfig,
} from './flowchart/index.js';
export * from './flowchart/types.js';
// The Schematic (#1381): `<Schematic>` with its namespace, the payload the
// renderer takes through the `Schematic` carrier — its kinds over the app's
// records, each closed behind East functions over bytes, its library's tabs,
// its rail and each source's shown keys — its shared keys, which index and
// searches a kind read by area reads a window through, and its density's
// raster and the cells of it that hold rows (#1393), and the types a Schematic is written with. `Schematic` here
// is the internal namespace — the public one, `Schematic.Payload`,
// `Schematic.Component` and the payload's types.
export {
    SchematicInternal as Schematic,
    SchematicTag,
    SchematicComponent,
    SchematicPayloadType,
    SchematicShapes,
    SchematicLibraryFactories,
    SchematicLibraryTabType,
    SchematicLibraryCardType,
    SCHEMATIC_DEF,
    SCHEMATIC_TEMPLATES,
    SCHEMATIC_WINDOW_READ_ROWS,
    SCHEMATIC_WINDOW_ROWS,
    buildSchematicLibrary,
    checkedSchematicTemplates,
    createSchematicPayload,
    isSchematicKind,
    isSchematicLayers,
    isSchematicTemplates,
    schematicAreaIndexes,
    schematicDensityCells,
    schematicDetails,
    schematicItems,
    schematicKeys,
    schematicLayers,
    schematicLinks,
    schematicNets,
    schematicRaster,
    schematicTabSources,
    schematicTemplates,
    schematicUnplacedPlan,
    schematicWindowPlan,
    schematicZones,
    type SchematicAreaIndexes,
    type SchematicDensityCell,
    type SchematicRaster,
    type SchematicUnplacedPlan,
    type SchematicWindowPlan,
    type SchematicTagType,
    type SchematicNamespace,
    type SchematicInternalNamespace,
    type SchematicTypes,
    type SchematicProps,
    type SchematicLayers,
    type SchematicLayersConfig,
    type SchematicNarrowedOptions,
    type SchematicItemsConfig,
    type SchematicZonesConfig,
    type SchematicLinksConfig,
    type SchematicNetsConfig,
    type SchematicDetailsConfig,
    type SchematicItems,
    type SchematicZones,
    type SchematicLinks,
    type SchematicNets,
    type SchematicDetails,
    type SchematicRecord,
    type SchematicEnd,
    type SchematicEndField,
    type SchematicSide,
    type SchematicStatusConfig,
    type SchematicStringField,
    type SchematicFloatField,
    type SchematicPlaceField,
    type SchematicViaField,
    type SchematicMembersField,
    type SchematicValuesOf,
    type SchematicTemplates,
    type SchematicTemplatesConfig,
    type SchematicKindPart,
    type SchematicLibrary,
    type SchematicLibraryContext,
    type SchematicLibraryKind,
    type SchematicLibraryTab,
    type SchematicLibraryTabConfig,
    type SchematicPatternConfig,
    type SchematicPolylineConfig,
    type SchematicVertexInput,
    type SchematicVertices,
    type SchematicToneLiteral,
} from './schematic/index.js';
export * from './schematic/types.js';
// Schedule (#1218, #1190): the kinds the Calendar and Plan's builder share,
// the checks a builder makes across its slots, and the kinds' wire, the
// Calendar's and Plan's. `Schedule` here is the internal namespace — the
// public one, `check` and the wire types.
export {
    ScheduleInternal as Schedule,
    scheduleCheck,
    scheduleTitled,
    type ScheduleNamespace,
    type ScheduleInternalNamespace,
} from './schedule/index.js';
export * from './schedule/types.js';
export {
    scheduleEvents,
    type ScheduleAtField, type ScheduleBacklog, type ScheduleAmounts, type ScheduleCaseOf, type ScheduleDictAmountField, type ScheduleDictDateTimeField, type ScheduleDictFloatField, type ScheduleEventKind, type ScheduleEventsBase,
    type ScheduleEventsConfig, type ScheduleFloatField, type ScheduleInstantEventsConfig, type ScheduleIntegerField, type ScheduleInstantField, type ScheduleInstantTemplate,
    type ScheduleOptionStringField, type ScheduleOverlapsLiteral, type ScheduleAllocations, type ScheduleQuantity, type ScheduleRecordHandle,
    type ScheduleResourceField, type ScheduleResourceOf, type ScheduleSetStringField, type ScheduleStateField, type ScheduleStatusCasesOf,
    type ScheduleStatusConfig, type ScheduleStatusField, type ScheduleStringField, type ScheduleTemplate, type ScheduleTimeStepField,
    type ScheduleValuesOf,
} from './schedule/events.js';
// What a builder publishes (#1367): the app's record of periods, its status a field of the app's.
export { schedulePeriods, type SchedulePeriods, type SchedulePeriodsConfig } from './schedule/periods.js';
export { SCHEDULE_PATCH_DOOR } from './schedule/session.js';
export {
    SCHEDULE_DEF, scheduleResources, type ScheduleResourceAccessor, type ScheduleResourceAccessors, type ScheduleResourceKind,
    type ScheduleResourcesConfig,
} from './schedule/resources.js';
export { scheduleDays, scheduleUnscheduled } from './schedule/days.js';
// The number the Allocation's and the Roster's pure functions write, one printer for both.
export { scheduleNumberText } from './schedule/words.js';
// The window reader (#1199): an event kind's record read a window at a time,
// through its day index and its backlog index — the Calendar's and Plan's —
// and one entry of a record read by its key, through its own entries.
export {
    SCHEDULE_INDEX_PAGE, ScheduleKeyReadType, checkEntries, checkIndexWindow, joinRefusal, optionOf, scheduleBacklogWindow, scheduleDayWindow,
    scheduleEntryByKey, scheduleLastKey, scheduleLastKeyInCase, type ScheduleWindowProp,
} from './schedule/window.js';
export { SchedulePatchTypeFor, schedulePatch, type SchedulePatchInput, type SchedulePatchOf } from './schedule/patch.js';
// A row's fields written by their paths (#1390), through a variant's case too (#1549): the setters an inspector's edit
// of a Schedule kind's field and an author's card on a Schematic entity write through.
export { fieldSetters, type FieldSetter } from './schedule/fields.js';
// A new row's values where a template may give them: what every kind's `create` starts its row from.
export { templateValues } from './schedule/templates.js';
// The most events a builder reads and draws of one kind over what it reads at once (#1039): a kind's window through its
// source is counted first and read only within it; past it, its rows shade from its summary or are hatched.
export { SCHEDULE_EVENT_CAP } from './schedule/record-window.js';
// The rows a builder's reader read of a kind's cells (#1771): what each kind's read seams take through a handle, at its
// own cells type — the rows as the page unpacked them, which the renderer answers.
export { scheduleCellRows } from './schedule/cell-rows.js';
// A builder's reference record (#1551): its slice's `reference` source, which the Roster and the Allocation window as their
// own kind's and read for their check alone, its rows carried as bytes beside their type.
export { SCHEDULE_REFERENCE, ScheduleReferenceType } from './schedule/reference.js';
// The optimiser's request and answer over a builder's kinds (#1409, east-workspace#1622): what a Calendar's and a Plan's
// `optimise` is held to — the window in view and the rail's narrowing in, a patch of each event kind's record out — and
// the records by slot a run's answer is built over.
export {
    ScheduleOptimiseRequestType, ScheduleOptimiseResultTypeFor, scheduleOptimiseBinding, scheduleOptimiseRecords,
    type ScheduleOptimiseRecords, type ScheduleOptimiseResultType,
} from './schedule/optimise.js';
export {
    Ontology,
    OntologyComponent,
    OntologyPayloadType,
    OntologyStyleType,
    type OntologyOptions,
    NodeKindType,
    LinkKindType,
    NodeType,
    LinkType,
    OntologyMetadataType,
    OntologyType,
    type OntologyStructType,
    OntologyViewType,
    type OntologyViewLiteral,
} from './ontology/index.js';
export { Decision } from './decision/index.js';
export {
    DecisionType,
    DecisionOptionType,
    UrgencyType,
    type UrgencyLiteral,
    StakesLevelType,
    type StakesLevelLiteral,
    EvidenceType,
    AnswerType,
    type AnswerLiteral,
    VerdictType,
    ReferenceType,
    JudgementInputType,
    DecisionConstraintType,
    PromptType,
    LeverType,
    judgementInputType,
    type PromptInput,
    type LeverInput,
    type DecisionInput,
    type DecisionOptionInput,
    type EvidenceInput,
    type DecisionReferenceInput,
    type DecisionJudgementInput,
} from './decision/types.js';
export {
    decisionBind,
    decisionBindPlatformFn,
    DecisionBindPrimitives,
    DecisionHandleType,
    DecisionHandleRefType,
    CommitStateType,
    JudgementsType,
    type DecisionHandle,
    type DecisionBindOptions,
} from './decision/bind.js';
export {
    DecisionQueue,
    DecisionQueueComponent,
    DecisionQueuePayloadType,
    DecisionUpdateType,
    type DecisionQueueOptions,
} from './decision/queue.js';
export {
    DecisionJournal,
    DecisionJournalComponent,
    DecisionJournalPayloadType,
    type DecisionJournalOptions,
} from './decision/journal.js';

export * from "./calendar/index.js";

// Roster renderer contracts and the shared pure domain functions.
export * from "./roster/index.js";
export * from "./roster/types.js";
export * from "./roster/library.js";
export * from "./roster/coverage.js";
export * from "./roster/rules.js";
export * from "./roster/fit.js";
export * from "./roster/times.js";
export * from "./roster/lists.js";
export * from "./roster/targets.js";

// The Allocation's renderer contracts, its adapters and its pure functions,
// which the renderer compiles over the bookings' row type (#1371).
export * from "./allocation/index.js";
export * from "./allocation/types.js";
export * from "./allocation/functions.js";
export * from "./allocation/adapters.js";
export * from "./allocation/panels.js";
export * from "./allocation/stock.js";
export * from "./allocation/optimise-runs.js";
