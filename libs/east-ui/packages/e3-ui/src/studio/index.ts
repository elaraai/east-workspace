/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Studio (#787) — components developers publish as code, the sources a
 * surface lists, and the pages operators build from components, visuals over
 * those sources, and text blocks (#1669), in rows and columns that nest
 * (#1962).
 *
 * @packageDocumentation
 */

import {
    StudioComponentType,
    StudioComponents,
    StudioFrameType,
} from "./component.js";
import {
    StudioCellChangeType,
    StudioCellType,
    StudioChangeType,
    StudioEntryKindType,
    StudioEntryType,
    StudioKeyType,
    StudioLiveType,
    StudioPageFilterType,
    StudioPageType,
    StudioPages,
    StudioPagesType,
    StudioStatusType,
    placements,
} from "./pages.js";
import { studioAcross, studioDown, studioPagesValue } from "./value.js";
import { StudioPage, StudioVersionType } from "./page.js";
import { StudioBuilder } from "./builder.js";
import { StudioLibrary, StudioShowsType } from "./library.js";
import {
    StudioAxisSpanType,
    StudioAxisType,
    StudioChartType,
    StudioClickType,
    StudioContentType,
    StudioDeckStatusType,
    StudioDeckType,
    StudioFollowType,
    StudioGroupType,
    StudioKpiType,
    StudioListType,
    StudioMeasureType,
    StudioRightAxisType,
    StudioTableType,
    StudioTextType,
    StudioValueType,
    StudioViewType,
    StudioVisualType,
    StudioVisuals,
} from "./content.js";
import { StudioFilterType } from "./filter.js";
import { StudioMigrations } from "./migrations.js";
import { StudioFieldType, StudioSourceType, createSource } from "./source.js";
import { StudioAlertBell } from "./alert-bell.js";
import {
    StudioAlertCheckType,
    StudioAlertFiringType,
    StudioAlertStepType,
    StudioAlertType,
    StudioAlertsType,
    alertFiring,
    deleteAlertsOf,
    saveAlerts,
} from "./alerts.js";

export {
    StudioAlertChangesType,
    StudioAlertCheckType,
    StudioAlertFiringType,
    StudioAlertStepType,
    StudioAlertType,
    StudioAlertsHandleType,
    StudioAlertsPatchType,
    StudioAlertsType,
    alertFiring,
    deleteAlertsOf,
    saveAlerts,
    studioAlertOpenedKey,
    type StudioAlertsHandle,
} from "./alerts.js";
export {
    StudioAlertBell,
    StudioAlertBellComponent,
    StudioAlertBellPayloadType,
    type StudioAlertBellOptions,
} from "./alert-bell.js";

export {
    StudioComponentType,
    StudioFrameType,
    componentNames,
    dataName,
    readNames,
    type StudioComponentMeta,
    type StudioFrameLiteral,
} from "./component.js";
export {
    StudioCellChangeType,
    StudioCellType,
    StudioChangeType,
    StudioEntryKindType,
    StudioEntryType,
    StudioKeyType,
    StudioLiveType,
    StudioPageFilterChangesType,
    StudioPageFilterType,
    StudioPageType,
    StudioEntryReadType,
    StudioPagesHandleType,
    StudioPagesType,
    StudioPagesWriteType,
    StudioStatusType,
    deleteEntry,
    newTemplate,
    publishEntry,
    revertEntry,
    saveCells,
    saveCellsAt,
    saveFilters,
    saveFiltersAt,
    studioEntry,
    placements,
    type StudioPagesHandle,
} from "./pages.js";
export {
    studioAcross, studioDown, studioPagesValue,
    type StudioPageInput, type StudioTemplateInput, type StudioCellInput, type StudioGroupSize, type StudioLayoutInput, type StudioLiveInput,
} from "./value.js";
export {
    StudioAxisSpanType,
    StudioAxisType,
    StudioAxisValueType,
    StudioAxisZeroType,
    StudioBetterType,
    StudioChartType,
    StudioClickType,
    StudioComboChartType,
    StudioContentType,
    StudioDashType,
    StudioDeckReadType,
    StudioDeckStatusType,
    StudioDeckType,
    StudioFollowType,
    StudioGroupType,
    StudioKpiType,
    StudioLegendType,
    StudioListType,
    StudioMeasureType,
    StudioPeriodType,
    StudioPieChartType,
    StudioPieLegendType,
    StudioRightAxisType,
    StudioScatterChartType,
    StudioSeriesChartType,
    StudioSeriesMarkType,
    StudioSeriesSplitType,
    StudioSeriesStyleType,
    StudioSeriesType,
    StudioSortType,
    StudioStackType,
    StudioTableType,
    StudioTextType,
    StudioValueType,
    StudioViewType,
    StudioVisualType,
    StudioVisuals,
    contentChange,
    contentWords,
    textParagraphs,
    viewIcon,
    viewWords,
    visualWords,
    type StudioAxis,
    type StudioAxisOptions,
    type StudioAxisSpan,
    type StudioAxisSpanOptions,
    type StudioAxisValue,
    type StudioComboOptions,
    type StudioContent,
    type StudioDashLiteral,
    type StudioDeckStatus,
    type StudioDeckStatusOptions,
    type StudioGroup,
    type StudioGroupOptions,
    type StudioRightAxis,
    type StudioSeries,
    type StudioSeriesMarkLiteral,
    type StudioSeriesOptions,
    type StudioSeriesStyle,
    type StudioSeriesStyleOptions,
    type StudioValue,
    type StudioValueOptions,
    type StudioView,
    type StudioVisual,
    type StudioVisualOptions,
} from "./content.js";
export {
    StudioFieldKindType,
    StudioFieldType,
    StudioSourceType,
    createSource,
    sourceName,
    sourceNames,
    sourceRowsOf,
    studioSources,
    type StudioSourceDeclaration,
    type StudioSourceField,
    type StudioSourceMeta,
    type StudioSourceRows,
} from "./source.js";
export {
    StudioFilterType, StudioFiltersType, studioFiltersKey,
    StudioPickType, StudioClickedType, StudioSelectionsType, studioSelectionsKey,
} from "./filter.js";
export { StudioFormatChoiceType, choiceFormat, editedFormatChoice, formatChoice, isCurrencyCode, type StudioFormatChoice } from "./format.js";
export {
    EMPTY_SERIES_STYLE,
    SERIES_COLOR_TOKENS,
    StudioColorChoiceType,
    StudioCurveChoiceType,
    StudioDashChoiceType,
    StudioSeriesStyleFormType,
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
    type StudioSeriesStyleForm,
    type StudioStyleField,
} from "./series.js";
export {
    StudioEntryV1Type, StudioEntryV2Type, StudioEntryV3Type, StudioEntryV4Type, StudioEntryV5Type, StudioMigrations, cellContent, entryFields,
    entryPublished, chartAxes, entryLayout, type StudioMigrationsNamespace,
} from "./migrations.js";
export {
    StudioPage,
    StudioPageComponent,
    StudioPagePayloadType,
    StudioVersionType,
    type StudioPageOptions,
    type StudioVersionLiteral,
} from "./page.js";
export {
    StudioBuilder,
    StudioBuilderComponent,
    StudioBuilderPayloadType,
    type StudioBuilderOptions,
} from "./builder.js";
export {
    builderKeys,
    paletteCards,
    palettePages,
    PaletteCardType,
    PalettePageType,
} from "./palette.js";
export {
    canvasTiles,
    componentFrames,
    contentFramed,
    contentTile,
    CanvasTileType,
    StudioSaveTemplatePayloadType,
} from "./canvas.js";
export {
    StudioLibrary,
    StudioLibraryComponent,
    StudioLibraryInPlaceType,
    StudioLibraryPayloadType,
    StudioShowsType,
    layoutSummary,
    nameWriteRefusal,
    type StudioLibraryInPlaceOptions,
    type StudioLibraryOptions,
} from "./library.js";
export {
    PublishChangeType,
    PublishStandingType,
    PublishSummaryType,
    StudioPublishPayloadType,
    publishSummary,
    publishRefusal,
} from "./publish.js";
export {
    inspectorSelection,
    InspectorContentType,
    InspectorLayoutType,
    InspectorSelectionType,
    StudioInspectorPayloadType,
} from "./inspector.js";
export {
    StudioKindEditorType,
    StudioKindOptionType,
    StudioKindType,
    StudioPillType,
    StudioViewEditorType,
    StudioWellHoldsType,
    StudioWellType,
    studioEditors,
    type StudioKind,
    type StudioKindEditor,
    type StudioKindLiteral,
    type StudioPill,
    type StudioViewEditor,
    type StudioWell,
} from "./editors.js";
export {
    emptyView,
    fieldGroup,
    fieldMeasures,
    kindOfView,
    mostUsedSource,
    placedPill,
    switchedView,
} from "./configure.js";
export { kindEditor, kindStruct, optionSpecs, withKindField } from "./kind.js";
export {
    fieldFits,
    movedInWell,
    pillFields,
    placedFields,
    placedInWell,
    removedFromWell,
    replacedInWell,
    wellMost,
    wellPills,
    withWellPills,
} from "./wells.js";
export { changedParts, savedKindFields } from "./changed.js";

/** The Studio's East types — what a solution declares its pages record with, and seeds it from. */
export interface StudioTypes {
    /** A Studio component ({@link StudioComponentType}). */
    Component: typeof StudioComponentType;
    /** How a component's placements are drawn ({@link StudioFrameType}). */
    Frame: typeof StudioFrameType;
    /** The pages record's type — every page and template, by key ({@link StudioPagesType}). */
    Pages: typeof StudioPagesType;
    /** A page's key ({@link StudioKeyType}). */
    Key: typeof StudioKeyType;
    /** One entry of the pages record: a page or a template, with its project, its title, its tags, its layout and its published version ({@link StudioEntryType}). */
    Entry: typeof StudioEntryType;
    /** What an entry is: a page or a template ({@link StudioEntryKindType}). */
    EntryKind: typeof StudioEntryKindType;
    /** A published version of a page ({@link StudioLiveType}). */
    Live: typeof StudioLiveType;
    /** A page's layout: its title, its placements and its starting filters ({@link StudioPageType}). */
    Page: typeof StudioPageType;
    /** One placement on a page, a tile or a group: the group it sits in, its sizes, its title and what it holds ({@link StudioCellType}). */
    Cell: typeof StudioCellType;
    /** One of a page's starting filters: what every reader's filters of it start as ({@link StudioPageFilterType}). */
    PageFilter: typeof StudioPageFilterType;
    /** Which layout of a page to draw ({@link StudioVersionType}). */
    Version: typeof StudioVersionType;
    /** What a page library's frame shows in place: the library, a page, or a page in the builder ({@link StudioShowsType}). */
    Shows: typeof StudioShowsType;
    /** What a placement holds: a component's key, a visual, a text block, or — a group — the way it lays out its placements ({@link StudioContentType}). */
    Content: StudioContentType;
    /** A visual: its source, its filter, its view, its click and the visual it follows ({@link StudioVisualType}). */
    Visual: StudioVisualType;
    /** What a visual draws: a KPI, a chart, a table, a list or a deck ({@link StudioViewType}). */
    View: StudioViewType;
    /** A KPI ({@link StudioKpiType}). */
    Kpi: typeof StudioKpiType;
    /** A chart, by its kind ({@link StudioChartType}). */
    Chart: typeof StudioChartType;
    /** A measure axis as its chart's author set it: its least and greatest values, whether it starts at zero and its ticks (#1960, {@link StudioAxisType}). */
    Axis: typeof StudioAxisType;
    /** A combo chart's right axis: its own scale or the left's (#1960, {@link StudioRightAxisType}). */
    RightAxis: typeof StudioRightAxisType;
    /** A time axis's span: where it starts and where it ends (#1960, {@link StudioAxisSpanType}). */
    AxisSpan: typeof StudioAxisSpanType;
    /** A table, by its kind ({@link StudioTableType}). */
    Table: typeof StudioTableType;
    /** A list ({@link StudioListType}). */
    List: typeof StudioListType;
    /** A deck: a card an item, as east-ui's `Deck` draws them (#1879, {@link StudioDeckType}). */
    Deck: typeof StudioDeckType;
    /** One value of a deck's status field and its colour ({@link StudioDeckStatusType}). */
    DeckStatus: typeof StudioDeckStatusType;
    /** One value of a visual: a measure, and how it reads ({@link StudioValueType}). */
    Value: StudioValueType;
    /** What a value measures ({@link StudioMeasureType}). */
    Measure: typeof StudioMeasureType;
    /** What a visual groups its rows by ({@link StudioGroupType}). */
    Group: StudioGroupType;
    /** A text block ({@link StudioTextType}). */
    Text: typeof StudioTextType;
    /** What a click on a visual does ({@link StudioClickType}). */
    Click: typeof StudioClickType;
    /** The visual a visual follows ({@link StudioFollowType}). */
    Follow: typeof StudioFollowType;
    /** One filter of a page: a jq condition every visual of one source reads through ({@link StudioFilterType}). */
    Filter: typeof StudioFilterType;
    /** A source a surface's visuals may read ({@link StudioSourceType}). */
    Source: typeof StudioSourceType;
    /** One field of a source ({@link StudioFieldType}). */
    Field: typeof StudioFieldType;
    /** The alerts record's type — every alert, by its name (#1674, {@link StudioAlertsType}). */
    Alerts: StudioAlertsType;
    /** An alert: a condition on a visual's rows, its filters, whether it is paused and its latest firing ({@link StudioAlertType}). */
    Alert: StudioAlertType;
    /** An alert's latest firing: when, how many rows met it and which, and when it stopped ({@link StudioAlertFiringType}). */
    AlertFiring: typeof StudioAlertFiringType;
}

/** The type of the {@link Studio} namespace — what a solution mounts and declares. */
export interface StudioNamespace {
    /** Declares a component: a self-contained East UI function, and what the palette shows of it. */
    component: typeof StudioComponents.component;
    /** Declares a source a surface's visuals may read: a bound handle, and what operators see of it ({@link createSource}). */
    source: typeof createSource;
    /** Builds a placement's content and a visual's parts, each with its defaults, for a pages record's seeds ({@link StudioVisuals}). */
    visual: typeof StudioVisuals;
    /** The pages record's value: every page and template a solution ships in it, each built as every write builds an entry ({@link studioPagesValue}). */
    value: typeof studioPagesValue;
    /** A row of placements, as the flat placements a layout holds: a group laying them out across, each placement's `parent` written ({@link studioAcross}). */
    across: typeof studioAcross;
    /** A column of placements, as the flat placements a layout holds: a group laying them out down, each placement's `parent` written ({@link studioDown}). */
    down: typeof studioDown;
    /**
     * The pages record's migration steps ({@link StudioMigrations}). A record lists the ones it has not applied:
     * `migration.rows("entry_fields", Studio.migrations.entryFields)`, then
     * `migration.rows("entry_published", Studio.migrations.entryPublished)`, then
     * `migration.rows("chart_axes", Studio.migrations.chartAxes)`, then
     * `migration.rows("entry_layout", Studio.migrations.entryLayout)` where it was first declared once a placement held
     * content, and all four after `migration.rows("cell_content", Studio.migrations.cellContent)` where it lists that
     * step or still holds the form before it.
     */
    migrations: typeof StudioMigrations;
    /** `<Studio.Builder>` — the builder: the open page's canvas, the palette and the inspector beside it, and the publish preview. */
    Builder: typeof StudioBuilder;
    /** `<Studio.Library>` — the pages and templates as cards, in a grid its rail narrows, and where new pages start. */
    Library: typeof StudioLibrary;
    /** `<Studio.Page>` — one page with no chrome, its live or draft layout on the snap grid. */
    Page: typeof StudioPage;
    /** `<Studio.AlertBell>` — the bell for a host's bar: how many alerts are firing, and the list of them (#1674). */
    AlertBell: typeof StudioAlertBell;
    /** The Studio's East types. */
    Types: StudioTypes;
}

const types: StudioTypes = {
    Component: StudioComponentType,
    Frame: StudioFrameType,
    Pages: StudioPagesType,
    Key: StudioKeyType,
    Entry: StudioEntryType,
    EntryKind: StudioEntryKindType,
    Live: StudioLiveType,
    Page: StudioPageType,
    Cell: StudioCellType,
    PageFilter: StudioPageFilterType,
    Version: StudioVersionType,
    Shows: StudioShowsType,
    Content: StudioContentType,
    Visual: StudioVisualType,
    View: StudioViewType,
    Kpi: StudioKpiType,
    Chart: StudioChartType,
    Axis: StudioAxisType,
    RightAxis: StudioRightAxisType,
    AxisSpan: StudioAxisSpanType,
    Table: StudioTableType,
    List: StudioListType,
    Deck: StudioDeckType,
    DeckStatus: StudioDeckStatusType,
    Value: StudioValueType,
    Measure: StudioMeasureType,
    Group: StudioGroupType,
    Text: StudioTextType,
    Click: StudioClickType,
    Follow: StudioFollowType,
    Filter: StudioFilterType,
    Source: StudioSourceType,
    Field: StudioFieldType,
    Alerts: StudioAlertsType,
    Alert: StudioAlertType,
    AlertFiring: StudioAlertFiringType,
};

/**
 * The Studio — components developers publish as code (`Studio.component`),
 * the sources a surface lists (`Studio.source`), the pages record operators
 * build (`Studio.Types.Pages`, the entries it ships `Studio.value`, their
 * content built with `Studio.visual` and nested with `Studio.across` and
 * `Studio.down`, its migrations `Studio.migrations`), the
 * alerts record it may declare
 * (`Studio.Types.Alerts`, #1674), and the components a solution mounts: the
 * builder (`<Studio.Builder>`), the page library (`<Studio.Library>`), one
 * page (`<Studio.Page>`) and the bell for its bar (`<Studio.AlertBell>`).
 */
export const Studio: StudioNamespace = {
    component: StudioComponents.component,
    source: createSource,
    visual: StudioVisuals,
    value: studioPagesValue,
    across: studioAcross,
    down: studioDown,
    migrations: StudioMigrations,
    Builder: StudioBuilder,
    Library: StudioLibrary,
    Page: StudioPage,
    AlertBell: StudioAlertBell,
    Types: types,
};

/**
 * The type of the internal Studio namespace — the public one, and the page
 * functions behind the builder and the page library.
 */
export interface StudioInternalNamespace extends Omit<StudioNamespace, "Types"> {
    /** An entry of the pages record, built: its project its key's and its title its layout's — what every write builds one through. */
    entry: typeof StudioPages.entry;
    /** Saves a page's placements — the builder canvas's Apply, one patch to the page's draft. */
    save: typeof StudioPages.save;
    /** Saves a page's starting filters — the builder's Apply of them, one patch to the page's draft. */
    saveFilters: typeof StudioPages.saveFilters;
    /** Publishes a page: the patch that makes its draft its next live version. */
    publish: typeof StudioPages.publish;
    /** Reverts a page: the patch that makes its live version's layout its draft. */
    revert: typeof StudioPages.revert;
    /** Starts a page, from a template's layout or blank, with its tags: the patch that inserts it. */
    newPage: typeof StudioPages.newPage;
    /** Saves a page's draft as a template: the patch that inserts it. */
    saveTemplate: typeof StudioPages.saveTemplate;
    /** Saves a page's placements, checked against its entry as its surface read it by key (#1892). */
    saveAt: typeof StudioPages.saveAt;
    /** Saves a page's starting filters, checked against its entry as its surface read it by key (#1892). */
    saveFiltersAt: typeof StudioPages.saveFiltersAt;
    /** Publishes a page from its entry as read by key (#1892). */
    publishEntry: typeof StudioPages.publishEntry;
    /** Reverts a page from its entry as read by key (#1892). */
    revertEntry: typeof StudioPages.revertEntry;
    /** Starts a template from a layout: the patch that inserts it (#1895). */
    newTemplate: typeof StudioPages.newTemplate;
    /** Deletes an entry as it was read by key: the patch that removes it (#1895). */
    deleteEntry: typeof StudioPages.deleteEntry;
    /** Deletes a page's alerts: the patch that removes each (#1895). */
    deleteAlertsOf: typeof deleteAlertsOf;
    /** The changes from one layout of a page to another. */
    changes: typeof StudioPages.changes;
    /** A page's placements that are not groups, in its order: what every reader that walks a page's placements walks (#1962, {@link placements}). */
    placements: typeof placements;
    /** A page's status: live or draft. */
    status: typeof StudioPages.status;
    /** Saves a batch of writes to alerts — a Save, a pause, a delete, a firing — one patch through the alerts record (#1674). */
    saveAlerts: typeof saveAlerts;
    /** What a check does to an alert's firing: it fires, it clears, or nothing (#1674). */
    alertFiring: typeof alertFiring;
    /** The Studio's East types, and those of the change list, a page's status and an alert's check. */
    Types: StudioTypes & {
        /** One change between two layouts of a page ({@link StudioChangeType}). */
        Change: typeof StudioChangeType;
        /** One change to a placement ({@link StudioCellChangeType}). */
        CellChange: typeof StudioCellChangeType;
        /** A page's status ({@link StudioStatusType}). */
        Status: typeof StudioStatusType;
        /** What a check of an alert found ({@link StudioAlertCheckType}). */
        AlertCheck: typeof StudioAlertCheckType;
        /** What a check does to an alert's firing ({@link StudioAlertStepType}). */
        AlertStep: typeof StudioAlertStepType;
    };
}

/**
 * The internal Studio namespace — `@elaraai/e3-ui/internal`'s `Studio`: the
 * public namespace, and the page functions the renderers and the tests call.
 *
 * @internal
 */
export const StudioInternal: StudioInternalNamespace = {
    component: StudioComponents.component,
    source: createSource,
    visual: StudioVisuals,
    value: studioPagesValue,
    across: studioAcross,
    down: studioDown,
    migrations: StudioMigrations,
    Builder: StudioBuilder,
    Library: StudioLibrary,
    Page: StudioPage,
    AlertBell: StudioAlertBell,
    entry: StudioPages.entry,
    save: StudioPages.save,
    saveFilters: StudioPages.saveFilters,
    publish: StudioPages.publish,
    revert: StudioPages.revert,
    newPage: StudioPages.newPage,
    saveTemplate: StudioPages.saveTemplate,
    saveAt: StudioPages.saveAt,
    saveFiltersAt: StudioPages.saveFiltersAt,
    publishEntry: StudioPages.publishEntry,
    revertEntry: StudioPages.revertEntry,
    newTemplate: StudioPages.newTemplate,
    deleteEntry: StudioPages.deleteEntry,
    deleteAlertsOf,
    changes: StudioPages.changes,
    placements,
    status: StudioPages.status,
    saveAlerts,
    alertFiring,
    Types: {
        ...types,
        Change: StudioChangeType,
        CellChange: StudioCellChangeType,
        Status: StudioStatusType,
        AlertCheck: StudioAlertCheckType,
        AlertStep: StudioAlertStepType,
    },
};
