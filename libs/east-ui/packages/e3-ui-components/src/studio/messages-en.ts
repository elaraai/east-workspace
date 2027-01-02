/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Studio's English messages (#996, #997, #998, #1000): the default of the
 * message table `messages.ts` types — every word the Studio's renderers say
 * themselves, in English.
 *
 * @packageDocumentation
 */

import { withArticle } from "../shared/article.js";
import { capitalised } from "../shared/capital.js";
import { writeWords } from "../shared/write-words.js";
import type { StudioMessages } from "./messages.js";

/** What each chart kind is for, under its segments: the spec's words for a column, and the Chart chapter's for the rest. */
const KIND_SAYS: Readonly<Record<string, string>> = {
    column: "categories or periods side by side",
    bar: "categories compared by length",
    line: "a value over time",
    area: "a value over time, filled to its base",
    combo: "lines, points, areas, columns and bands on one x axis",
    scatter: "one point per group, at two values",
    pie: "one value's shares of its total",
};

/** What a visual draws, mid-sentence: what a follower's prompt names it by. */
const VIEW_NOUN: Readonly<Record<"kpi" | "chart" | "table" | "list" | "deck", string>> = { kpi: "KPI", chart: "chart", table: "table", list: "list", deck: "deck" };

/** The theme's status colours, as a deck's statuses name them. */
const STATUS_COLOR: Readonly<Record<"success" | "warning" | "danger" | "info" | "neutral", string>> = {
    success: "Success", warning: "Warning", danger: "Danger", info: "Info", neutral: "Neutral",
};

/** A chart's axes, mid-sentence: what the closed Axes heading names. */
const AXIS_WORD: Readonly<Record<"value" | "x" | "left" | "right" | "y", string>> = { value: "value", x: "x", left: "left", right: "right", y: "y" };

/** A chart's axes, as each group in its Axes section is headed: a combo's two measure axes are its y axes, named by their side. */
const AXIS_NAME: Readonly<Record<"value" | "x" | "left" | "right" | "y", string>> = {
    value: "Value axis", x: "X axis", left: "Y axis (left)", right: "Y axis (right)", y: "Y axis",
};

/** The Studio's English messages — the default table. */
export const studioMessages: StudioMessages = {
    ...writeWords,
    publishUnknown: () => "Not known whether this was published. Publish again only if it isn't live.",
    statusDraft: () => "Draft",
    statusLive: () => "Live",
    statusLiveEdited: () => "Live · edited",
    statusPublishedEdited: () => "Published · draft has changes",
    statusTemplate: () => "Template",
    publish: () => "Publish",
    publishItem: () => "Publish…",
    more: () => "More",
    saveAsTemplateItem: () => "Save as template…",
    noPageOpen: () => "No page open",
    noPageOpenHint: ({ project, page }) =>
        `${project} has no page ${page}. Open a page from the palette's Pages tab, or start one from the page library.`,
    components: () => "Components",
    componentNoun: () => ({ singular: "component", plural: "components" }),
    pageNoun: () => ({ singular: "page", plural: "pages" }),
    logicFixed: () => "Logic fixed by the developer",
    category: () => "Category",
    tags: () => "Tags",
    collections: () => "Collections",
    inspector: () => "Inspector",
    noComponent: ({ key }) => `No component "${key}"`,
    noComponentHint: () => "This surface lists no component with this key.",
    twoComponents: ({ key }) => `Two components share the key "${key}"`,
    twoComponentsHint: () => "A surface lists each component once.",
    noSource: ({ key }) => `No source "${key}" is listed`,
    noSourceHint: () => "This surface lists no source with this key.",
    wellsEmpty: () => "Add fields to draw it",
    wellNeeded: ({ label, value }) => (value ? `A number in ${label}` : `A field in ${label}`),
    sourcePicked: () => "Pick a source",
    noField: ({ source }) => `${source} has no field`,
    pickAnotherField: () => "Pick another field",
    metaLoading: () => "loading",
    metaNeedsField: () => "needs a field",
    metaBy: ({ by }) => `by ${by}`,
    metaShown: ({ shown, of }) => `${shown} of ${of}`,
    noRange: ({ source }) => `${source} has no date to compare periods by`,
    noRangeHint: () => "Measure this value over the current period instead.",
    needsWindow: ({ source }) => `Comparing periods needs a date filter on ${source}`,
    needsWindowHint: () => "Filter the page by date to compare it with another period.",
    filters: () => "Filters",
    startingFilters: () => "Starting filters",
    startingFiltersHint: () => "Every reader starts with these filters, and can change or clear them.",
    addStartingFilter: () => "Add starting filter",
    changeStartingFilter: () => "Change starting filter",
    removeStartingFilter: () => "Remove starting filter",
    clearStartingFilters: () => "Clear starting filters",
    filtersSet: ({ n, count }) => (n === 0 ? "No filters" : n === 1 ? "1 filter" : `${count} filters`),
    filterOf: ({ source }) => `Filter · ${source}`,
    addFilterOf: ({ source }) => `Add filter · ${source}`,
    filterSource: () => "Source",
    filterSourceGone: ({ source }) => `This page no longer lists ${source}. Remove the filter.`,
    ownFilter: () => "Filter",
    ownFilterHint: () => "Narrows this visual alone, before the page's filters.",
    removeFilter: () => "Remove filter",
    followsLeader: ({ leader }) => `follows ${leader}`,
    leads: ({ count }) => `leads ${count}`,
    followNothing: () => "nothing selected",
    followRemoved: () => "leader removed",
    removedVisual: () => "Removed visual",
    followsName: ({ leader, selected }) => `Follows ${leader}: ${selected}`,
    followPrompt: ({ field, leader }) => `Pick ${withArticle(field)} in ${leader}`,
    followPromptHint: ({ field, view }) => `This ${VIEW_NOUN[view]} shows the ${field} you select.`,
    addLinked: () => "Add a linked visual",
    linkOnCanvas: () => "Link on the canvas",
    linkPick: ({ follower }) => `Click the visual ${follower} should follow`,
    linkPickHint: () => "The outlined visuals can lead. Esc cancels.",
    linkCycle: ({ leader }) => `${leader} follows this visual already: linking them would make a cycle.`,
    linkNothing: ({ leader }) => `${leader} has nothing to select, so nothing can follow it.`,
    linkFollow: ({ leader }) => `Follow ${leader}`,
    linkMatch: ({ leader, from }) => `${leader}'${leader.endsWith("s") ? "" : "s"} ${from} matches this visual's`,
    linkByName: ({ follower, source, leader, leaderSource }) => `Matched by name. ${follower} reads ${source}; ${leader} reads ${leaderSource}.`,
    linkSwitches: ({ leader, click }) =>
        `${leader} will select on click instead of ${click === "filter" ? "filtering the page" : click === "open" ? "opening a page" : "doing nothing"}.`,
    link: () => "Link",
    follows: () => "Follows",
    followsNothing: () => "Nothing",
    followsLeaders: () => "Visuals whose click selects",
    followsFind: () => "Find a visual…",
    followsHint: () => "Pick a visual whose click selects: this one then shows what is selected there.",
    followsCycle: () => "It follows this visual already",
    followsLine: ({ view, source }) => `${view} · ${source}`,
    match: () => "Match",
    matchFrom: ({ leader }) => `${leader}'${leader.endsWith("s") ? "" : "s"} field`,
    matchTo: () => "This visual's field",
    matchHint: ({ leaderSource, from, source, to }) =>
        `${leaderSource}'${leaderSource.endsWith("s") ? "" : "s"} ${from} against ${source}'${source.endsWith("s") ? "" : "s"} ${to}.`,
    matchIncompatible: ({ from, field }) => `Cannot match ${from} with ${field}`,
    followEmpty: () => "With nothing selected",
    followAll: () => "Show all",
    followAsk: () => "Ask to pick",
    stopFollowing: () => "Stop following",
    followGone: () => "The visual this one follows was removed",
    followGoneHint: () => "Link it to another visual, or stop following.",
    noData: () => "no data",
    noDataReason: ({ rows, source, causes }) => (causes.length === 0 ? `${source} has no rows` : `No ${rows} for ${causes.join(" · ")}`),
    sourceError: ({ source }) => `${source} could not be read`,
    retry: () => "Retry",
    answerGroups: ({ n, groups, nr, rows }) => `${groups} ${n === 1 ? "group" : "groups"} from ${rows} ${nr === 1 ? "row" : "rows"}`,
    answerStopped: () => "Its query stopped before it answered.",
    valueName: ({ measure, of, ofs, per }) => {
        switch (measure) {
            case "count": case "sum": return capitalised(of);
            case "mean": return `Average ${of}`;
            case "min": return `Lowest ${of}`;
            case "max": return `Highest ${of}`;
            case "distinct": return `Different ${ofs}`;
            case "ratio": return `${capitalised(of)} per ${per}`;
        }
    },
    changeAgainst: ({ period, name, value }) =>
        (period === "year_ago" ? `vs year ago ${value}` : period === "previous" ? `vs previous period ${value}` : `vs ${name} ${value}`),
    trendBy: ({ unit }) => `by ${unit}`,
    lowerBetter: () => "lower is better",
    unitPer: ({ unit, per }) => `${unit}/${per}`,
    goalGap: ({ gap, over }) => (over ? `${gap} over` : `${gap} to go`),
    goalShare: ({ share, goal }) => `${share} of goal ${goal}`,
    goalOf: ({ goal }) => `Goal ${goal}`,
    goalLabel: ({ goal }) => `goal ${goal}`,
    otherCount: ({ n }) => `Other ${n}`,
    rightAxis: ({ name }) => `${name} · right`,
    seriesSplitName: ({ name, value }) => `${name} · ${value}`,
    chartNoValues: () => "No values",
    scatterCaption: ({ x, xUnit, y, yUnit }) => `x ${xUnit === undefined ? x : `${x}, ${xUnit}`} · y ${yUnit === undefined ? y : `${y}, ${yUnit}`}`,
    pieNote: ({ unit, total }) => (unit === undefined ? `share of ${total}` : `${unit} · share of ${total}`),
    pieCaption: ({ unit }) => `${unit} · total`,
    quarterShort: ({ quarter }) => `Q${quarter}`,
    visualName: ({ value, by }) => `${value} by ${by}`,
    groupsBoth: ({ first, second }) => `${first} and ${second}`,
    groupsCross: ({ rows, columns }) => `${rows} · ${columns}`,
    valuesBoth: ({ first, second }) => `${first} and ${second}`,
    itemsName: ({ items }) => capitalised(items),
    bucketWord: ({ unit }) => unit,
    visualMenu: () => "Visual menu",
    showRows: () => "Show rows",
    exportCsv: () => "Export CSV",
    configure: () => "Configure",
    configuredBy: () => "Configured by",
    paletteVisuals: () => "Visuals · you configure",
    paletteDevelopers: () => "Built by developers",
    visualsCategory: () => "Visuals",
    textCard: () => "Text",
    textHeading: () => "Heading",
    textBody: () => "Body",
    newText: () => "Write here what the page says.",
    source: () => "Source",
    findSource: () => "Find a source",
    sourcesListed: () => "Sources",
    kind: () => "Kind",
    options: () => "Options",
    onClick: () => "On click",
    clickName: ({ click }) => (click === "select" ? "Select it" : click === "filter" ? "Filter this page" : click === "open" ? "Open a page" : "Nothing"),
    pageToOpen: () => "Page to open",
    findPage: () => "Find a page",
    cannotSet: ({ label }) => `${label} cannot take that value`,
    wells: () => "Wells",
    addToWell: ({ value }) => (value ? "Add a value" : "Add a field"),
    findField: () => "Find a field",
    fieldGroup: ({ numbers }) => (numbers ? "Numbers" : "Dimensions"),
    fieldKind: () => "Kind",
    fields: () => "Fields",
    fieldNoun: () => ({ singular: "field", plural: "fields" }),
    fieldInUse: () => "In use",
    fieldsOf: ({ source }) => `${source} fields`,
    dragFields: () => "Drag a field onto a well.",
    noFieldFound: () => "No field matches.",
    viewHint: () => "Switching view resets the wells.",
    kindHint: ({ label, kind }) => {
        const says = KIND_SAYS[kind];
        return says === undefined ? label : `${label} · ${says}`;
    },
    dropOn: ({ field, well }) => `Drop ${field} on ${well}`,
    openPage: ({ page }) => `Open ${page}`,
    clickOpens: () => "Opens the page narrowed to what is clicked.",
    pillTop: ({ top }) => `top ${top} + Other`,
    pillTopOnly: ({ top }) => `top ${top}`,
    filteredTag: () => "filtered",
    filteredBy: ({ filter }) => `Filtered: ${filter}`,
    noValueFor: ({ pick }) => `No value for ${pick}`,
    editPill: ({ label }) => `Edit ${label}`,
    removeFromWell: ({ label, well }) => `Remove ${label} from ${well}`,
    resetToCount: ({ well }) => `Reset ${well} to Count`,
    movePill: ({ label }) => `Move ${label}`,
    changeField: ({ label }) => `Change ${label}`,
    wellMissing: ({ source, field }) => `${source} has no field ${field}. Pick another or remove it.`,
    wellNeedsHigh: ({ name }) => `${name} is a band with no High field — open it to pick one.`,
    wellTakesFirst: ({ well }) => `${well} takes the first value only`,
    dropInto: ({ field, well }) => `Add ${field} to ${well}`,
    dropRefused: ({ field, well }) => `${well} cannot take ${field}`,
    wellFull: ({ well }) => `${well} takes no more`,
    aggregate: ({ measure, per }) => {
        switch (measure) {
            case "count": return "Count";
            case "sum": return "Sum";
            case "mean": return "Mean";
            case "min": return "Min";
            case "max": return "Max";
            case "distinct": return "Distinct";
            case "ratio": return `Per ${per}`;
        }
    },
    aggregates: () => "Aggregate",
    perAnother: () => "Per another field…",
    perField: () => "Per",
    chooseField: () => "Choose a field…",
    period: () => "Period",
    periodName: ({ period }) => (period === "current" ? "Current" : period === "previous" ? "Prev" : "Yr ago"),
    goal: () => "Goal",
    better: () => "Better",
    betterName: ({ better }) => (better === "higher" ? "Higher" : "Lower"),
    valueLabel: () => "Label",
    format: () => "Format",
    formatName: ({ format }) => (format === "auto" ? "Auto" : format === "number" ? "Number" : format === "percent" ? "Percent" : "Money"),
    formatHelp: () => "Auto shows it as its field's format says.",
    currencyCode: () => "Currency code",
    currencyCodeNeeded: () => "A currency's code is three letters, as AUD",
    axis: () => "Axis",
    axisSide: ({ right }) => (right ? "Right" : "Left"),
    seriesDrawAs: () => "Draw as",
    seriesMark: ({ mark }) => {
        switch (mark) {
            case "line": return "Line";
            case "line_points": return "Line + points";
            case "points": return "Points";
            case "area": return "Area";
            case "column": return "Column";
            case "band": return "Band";
        }
    },
    seriesMarkHint: ({ mark }) => {
        switch (mark) {
            case "line": return "Line · a continuous trace";
            case "line_points": return "Line + points · a trace with a dot at each bucket";
            case "points": return "Points · a dot at each bucket";
            case "area": return "Area · filled down to zero";
            case "column": return "Column · bars side by side or stacked";
            case "band": return "Band · shaded between this value and High";
        }
    },
    seriesHigh: () => "High",
    seriesHighPick: () => "Pick a number field",
    seriesHighHint: () => "A band draws nothing until High is set.",
    seriesInLegend: () => "In legend",
    seriesStyle: () => "Style",
    seriesColor: () => "Colour",
    seriesColorAuto: ({ inherited }) => (inherited ? "As the series" : "Auto"),
    seriesColorSwatch: ({ index }) => `Series ${index}`,
    seriesColorCustom: ({ color }) => `Custom (${color})`,
    seriesDash: () => "Dash",
    seriesDashName: ({ dash }) => {
        switch (dash) {
            case "inherit": return "As the series";
            case "solid": return "Solid";
            case "dashed": return "Dashed";
            case "dotted": return "Dotted";
        }
    },
    seriesWidth: () => "Width",
    seriesCurve: () => "Curve",
    seriesCurveName: ({ curve }) => {
        switch (curve) {
            case "inherit": return "As the series";
            case "smooth": return "Smooth";
            case "straight": return "Straight";
            case "step_before": return "Step before";
            case "step_after": return "Step after";
        }
    },
    seriesOpacity: () => "Opacity",
    seriesSize: () => "Point size",
    seriesFill: () => "Fill opacity",
    seriesRangeRefused: ({ field }) => {
        switch (field) {
            case "width": return "Width is between 0.5 and 12";
            case "opacity": return "Opacity is between 0 and 1";
            case "size": return "Point size is between 1 and 24";
            case "fill": return "Fill opacity is between 0 and 1";
        }
    },
    seriesSplitBy: () => "Split by",
    seriesSplitNone: () => "None",
    seriesSplitFindValue: () => "Find a value",
    seriesSplitValues: () => "Values",
    seriesSplitNoValues: () => "No values found yet.",
    pillRightAxis: () => "right",
    pillDash: ({ dash }) => dash,
    pillSplitBy: ({ field }) => `split by ${field}`,
    pillNeedsHigh: () => "needs high",
    pillNoValues: ({ values }) => (values.length === 0 ? "no values" : `no values for ${values.join(", ")}`),
    pillGoal: ({ goal }) => `goal ${goal}`,
    pillPeriod: ({ period }) => (period === "previous" ? "previous" : "year ago"),
    bucket: () => "Group by",
    bucketName: ({ unit }) => {
        switch (unit) {
            case "auto": return "Auto";
            case "hour": return "Hour";
            case "day": return "Day";
            case "week": return "Week";
            case "month": return "Month";
            case "quarter": return "Qtr";
            case "year": return "Year";
        }
    },
    order: () => "Order",
    orderName: ({ sort, date }) => {
        switch (sort) {
            case "natural": return date ? "Time order" : "Value order";
            case "high": return "High first";
            case "low": return "Low first";
            case "label": return "A to Z";
        }
    },
    keepFirst: () => "Keep the first",
    keepFirstHelp: () => "Empty keeps every group; the rest fold into Other.",
    other: () => "Other",
    quarterOf: ({ quarter, year }) => `Q${quarter} ${year}`,
    groupsShown: ({ shown, of, n }) => `Showing ${shown} of ${of} ${n === 1 ? "group" : "groups"}`,
    rowsShown: ({ first, last, of }) => `Showing ${first}–${last} of ${of}`,
    columnUnit: ({ label, unit }) => `${label} ${unit}`,
    rowsOf: ({ name }) => `Rows · ${name}`,
    rowsCount: ({ n, count }) => (n === 1 ? "1 row" : `${count} rows`),
    exportFailed: () => "The rows could not be exported",
    dismiss: () => "Dismiss",
    totalRow: () => "Total",
    noValue: () => "no data",
    measureWord: ({ measure }) => (measure === "mean" ? "average" : measure),
    goalMissed: ({ over }) => (over ? "above goal" : "below goal"),
    labelHeader: ({ first, second }) => (second === undefined ? first : `${first} · ${second}`),
    heatTop: ({ from }) => `≥${from}`,
    heatStep: ({ from, to }) => `${from}–${to}`,
    notPublished: ({ page }) => `${page} is not published yet`,
    notPublishedHint: () => "Publish it to show it here.",
    noPage: ({ page }) => `No page ${page}`,
    noPageHint: ({ project }) => `The project ${project} has no page by this name.`,
    blankSummary: () => "Empty page",
    placements: ({ n, count }) => `${count} ${n === 1 ? "component" : "components"}`,
    entryByline: ({ project, placements }) => `${project} · ${placements}`,
    openInBuilder: () => "Open in builder →",
    startFromTemplate: () => "Start a page →",
    openNow: () => "Open",
    openAction: () => "Open",
    startPageAction: () => "Start a page",
    cardActionOf: ({ action, title }) => `${action} ${title}`,
    editOf: ({ title }) => `Edit ${title}`,
    moreFor: ({ title }) => `More for ${title}`,
    backToLibrary: () => "Back to library",
    backToPage: ({ page }) => `Back to ${page}`,
    pageDeletedElsewhere: ({ title }) => `${title} was deleted`,
    pageDeletedElsewhereHint: () => "This page was deleted in another tab. Your unsaved edits are still here — save them as a new page or discard them.",
    saveAsNewPage: () => "Save as new page",
    discardEdits: () => "Discard",
    viewOrEdit: () => "View or edit",
    viewPage: () => "View",
    viewPublished: () => "Published",
    viewPublishedHint: () => "Shows the version last published. The draft's changes show once it is published.",
    editPage: () => "Edit",
    editUnsaved: ({ n, count }) => `Edit, ${count} unsaved ${n === 1 ? "change" : "changes"}`,
    pageFrame: () => "Page",
    pageLoading: () => "Loading page",
    pageUnread: () => "The page could not be read",
    duplicateItem: () => "Duplicate…",
    deleteItem: () => "Delete…",
    duplicate: () => "Duplicate",
    copyNameFor: ({ title }) => `${title} copy`,
    copyHint: ({ template }) => (template ? "Copies it as another template." : "Copies it as last saved. The copy starts as a draft."),
    cannotUndo: () => "Can't be undone",
    deleteAsk: ({ title }) => `Delete ${title}?`,
    deleteLive: ({ version }) => `Readers lose it now, with its live version, ${version}.`,
    deleteAlso: ({ draft, unsaved, unsavedCount, alerts, alertsCount }) => {
        // Each named only where the page has it; the first takes "its", and so do the alerts wherever they stand.
        const changes = `${unsavedCount} unsaved ${unsaved === 1 ? "change" : "changes"}`;
        const held = [
            ...(draft ? ["its draft"] : []),
            ...(unsaved > 0 ? [draft ? changes : `its ${changes}`] : []),
            ...(alerts > 0 ? [alerts === 1 ? "its alert" : `its ${alertsCount} alerts`] : []),
        ];
        if (held.length === 0) return undefined;
        const listed = held.length === 1 ? held[0]! : `${held.slice(0, -1).join(", ")} and ${held.at(-1)}`;
        // One thing goes; several go.
        const one = held.length === 1 && (draft || unsaved === 1 || alerts === 1);
        return `${capitalised(listed)} ${one ? "goes" : "go"} too.`;
    },
    deleteOpens: () => "A visual that opens it will show No page.",
    deleteNeverPublished: () => "It was never published: no reader loses it.",
    deleteTemplateKeeps: () => "Pages started from it keep what they took.",
    deleteVerb: ({ template }) => (template ? "Delete template" : "Delete page"),
    deleted: ({ title }) => `${title} deleted.`,
    deleteConflict: ({ title }) => `${title} changed since it was read, so it was not deleted. Review it and delete it again.`,
    alertsKept: ({ title, why }) => `${title} deleted, but its alerts could not be: ${why}`,
    selectedComponent: () => "Selected component",
    selectedVisual: () => "Selected visual",
    selectedText: () => "Selected text",
    selectedGroup: () => "Selected group",
    view: () => "View",
    data: () => "Data",
    readsNothing: () => "reads no data",
    configuration: () => "Configuration",
    fixedByDeveloper: () => "fixed by developer",
    noDescription: () => "No description",
    layout: () => "Layout",
    within: () => "Within",
    withinPage: () => "Page",
    width: () => "Width",
    height: () => "Height",
    sizeShare: () => "Share",
    sizeFixed: () => "Fixed",
    sizeContent: () => "Content",
    sizeFill: () => "Fill",
    percent: ({ percent }) => `${percent}%`,
    px: ({ px }) => `${px} px`,
    decreaseSize: ({ axis }) => (axis === "width" ? "Decrease width" : "Decrease height"),
    increaseSize: ({ axis }) => (axis === "width" ? "Increase width" : "Increase height"),
    fixedWidthNote: () => "A screen too narrow for it takes it down",
    fixedHeightNote: () => "A screen too short for it takes it down",
    arrangement: () => "Arrangement",
    across: () => "Across",
    down: () => "Down",
    equalShares: () => "Make shares equal",
    arrangementGroupOnly: () => "A group's own: pick one under Within",
    groupRow: () => "Row",
    groupColumn: () => "Column",
    groupMeta: ({ count, across }) => (across ? `${count} across` : `${count} down`),
    published: () => "Published component · logic immutable",
    nothingSelected: () => "Nothing selected",
    nothingSelectedHint: () => "Click a component on the grid to see what it reads and its layout.",
    pageLibrary: () => "Page library",
    libraryView: () => "Pages or templates",
    templateNoun: () => ({ singular: "template", plural: "templates" }),
    noPages: () => "No pages yet",
    noPagesHint: () => "Start one with New page.",
    noTemplates: () => "No templates yet",
    noTemplatesHint: () => "Save a page as a template in the builder.",
    noneMatch: ({ templates }) => `No ${templates ? "templates" : "pages"} match the filters`,
    noneMatchHint: ({ templates }) => `Change or clear the filters to see more ${templates ? "templates" : "pages"}.`,
    sourceKind: ({ templates }) => (templates ? "The Templates view's source isn't scoped to the templates" : "The Pages view's source isn't scoped to the pages"),
    sourceKindHint: ({ templates }) => (templates
        ? "Scope the slice's templates source to them, with scope: { kind: [\"template\"] }."
        : "Scope the slice's rows source to them, with scope: { kind: [\"page\"] }."),
    newPageIn: ({ project }) => `New page in ${project}`,
    newPage: () => "New page",
    pages: () => "Pages",
    live: () => "Live",
    draft: () => "Draft",
    templates: () => "Templates",
    pageName: () => "Page name",
    pageNameMissing: () => "Give the page a name to create it.",
    pageProject: () => "Project",
    pageProjectMissing: () => "Give the page a project to create it.",
    pageTagsHelp: () => "A word or two each, to find the page by.",
    startsFrom: ({ template }) => (template === undefined ? "Starts as a blank grid." : `Starts from ${template}.`),
    createPage: () => "Create page",
    cancel: () => "Cancel",
    nameTaken: ({ name }) => `${name} is already a page or a template here.`,
    saveAsTemplate: () => "Save as template",
    templateName: () => "Template name",
    templateNameMissing: () => "Give the template a name to save it.",
    saveTemplate: () => "Save template",
    templateNameFor: ({ page }) => `${page} template`,
    templateOpen: () => "A template is open — open a page to save it as a template",
    saveTemplateUnsaved: () => "Saves the page as last saved — unsaved edits on screen are not included.",
    preview: () => "Preview",
    devices: () => "Device",
    device: ({ device }) => (device === "desktop" ? "Desktop" : device === "tablet" ? "Tablet" : "Mobile"),
    exitPreview: () => "Exit preview",
    previewFrame: () => "Preview",
    exit: () => "Exit",
    readyToPublish: () => "Ready to publish",
    upToDate: () => "Up to date",
    templateNotPublished: () => "Templates are not published",
    version: ({ version }) => `v${version}`,
    liveVersion: () => "live",
    templateKind: () => "template",
    changesSince: ({ n, count, version }) => `${count} ${n === 1 ? "change" : "changes"} since ${version}`,
    changesFirst: ({ n, count }) => `${count} ${n === 1 ? "change" : "changes"} · first version`,
    noChangesSince: ({ version }) => `No changes since ${version}`,
    changeVerb: ({ change }) => {
        switch (change) {
            case "filters": return "Changed";
            case "added": return "Added";
            case "removed": return "Removed";
            case "moved": return "Moved";
            case "resized": return "Resized";
            case "retitled": return "Retitled";
            case "configured": return "Configured";
        }
    },
    saveAsDraft: () => "Save as draft",
    publishTo: ({ version }) => (version === undefined ? "Publish" : `Publish ${version}`),
    phoneComponentsIntro: () => "Tap a component, then tap where it goes on the page. On desktop you drag it onto the grid.",
    phonePagesIntro: () => "Tap a page to open it in the builder.",
    phoneOnPage: () => "on page",
    phoneDetails: () => "Details",
    phoneMove: () => "Move",
    phoneNothingFirst: () => "Tap a tile on the page to see what it reads and its layout.",
    phoneNothingThen: () => "Open Components to add one.",
    phoneTemplateHelp: ({ project, page }) => `Joins ${project}'s templates. ${page} stays as it is.`,
    phoneBack: () => "Back to the builder",
    phonePage: () => "Page",
    phoneChanges: () => "Changes",
    phoneWireCaption: ({ device, px }) => `${device} · ${px} px · the layout, each tile by name`,
    alertsOf: ({ name }) => `Alerts · ${name}`,
    alertsFiring: ({ n, count }) => (n === 1 ? "1 alert firing" : `${count} alerts firing`),
    newAlert: () => "New alert",
    alertNameFor: ({ name }) => `${name} alert`,
    alertName: () => "Alert name",
    alertNameMissing: () => "Give the alert a name to save it.",
    alertNameTaken: ({ name }) => `Another alert is named ${name}.`,
    alertNameTakenOnPage: ({ name, page }) => `Another alert on ${page} is named ${name}.`,
    alertScopeAll: () => "Checked on all rows (no page filters).",
    alertScopeFilters: ({ filters }) => `Checked with filters: ${filters}.`,
    alertBannerScopeAll: () => "checked on all rows (ignores current page filters)",
    alertBannerScopeOwn: () => "checked under its own saved filters",
    alertCondition: () => "Fires while a row",
    alertUnfinished: () => "Finish the condition to save the alert.",
    alertNow: () => "Now",
    alertRun: () => "Run",
    alertNowCount: ({ n, count, total, of }) => `${count} of ${of} ${total === 1 ? "row" : "rows"} ${n === 1 ? "meets" : "meet"} it now`,
    alertNowNone: ({ total, of }) => (total === 0 ? "The visual has no rows now" : total === 1 ? "Its one row does not meet it now" : `None of its ${of} rows meets it now`),
    alertNowWaits: () => "Finish the condition, then Run.",
    alertPaused: () => "Paused — not checked",
    alertSave: () => "Save",
    alertDelete: () => "Delete",
    alertDeleteConfirm: ({ name }) => `Delete ${name}?`,
    alertKeep: () => "Keep",
    alertTooMany: ({ count, limit }) => `This visual has ${count} rows: an alert watches at most ${limit}. Narrow it, or keep fewer groups.`,
    alertConflict: ({ name, why }) => `${name}: ${why}`,
    alertUnknown: () => "Not known whether this was saved. Look at the alerts before you press again.",
    alertCannot: () => "Fill this visual's wells to set an alert on it.",
    alertStatus: ({ status, at }) => {
        switch (status) {
            case "firing": return at === undefined ? "Firing" : `Firing since ${at}`;
            case "cleared": return at === undefined ? "Cleared" : `Cleared ${at}`;
            case "paused": return "Paused";
            case "watching": return "Watching";
            case "removed": return "Visual removed";
        }
    },
    alertBell: () => "Alerts",
    alertsHint: () => "Checked on the published page. An alert is saved as you write it, not with the page.",
    alertNoneFiring: () => "No alert is firing.",
    alertWhere: ({ page, at }) => `${page} · fired ${at}`,
    alertBanner: ({ name, at }) => `${name} fired at ${at}`,
    alertBannerRows: ({ n, count }) => (n === 1 ? "1 row met it" : `${count} rows met it`),
    valueWithUnit: ({ value, unit }) => `${value} ${unit}`,
    statusColor: ({ color }) => STATUS_COLOR[color],
    statusColors: ({ value }) => `Colour of ${value}`,
    statusPulse: () => "Pulse",
    statusRows: ({ n, count }) => (n === 1 ? "1 row" : `${count} rows`),
    statusesNeedField: () => "Put a text field in Status to colour its values.",
    statusesHint: () => "By rank shows the first of these an item's rows hold; ⌥↑ and ⌥↓ move one. A value with no colour is neutral.",
    foldSaid: ({ words }) => `· ${words.join(", ")}`,
    pillSettings: ({ name }) => `${name} settings`,
    seriesGoalFormat: () => "Goal and format",
    styleSwatch: ({ index }) => `series ${index}`,
    styleDash: ({ dash }) => dash,
    styleCurve: ({ curve }) => (curve === "step_before" ? "step before" : curve === "step_after" ? "step after" : curve),
    styleOpacity: ({ value }) => `opacity ${value}`,
    styleSize: ({ value }) => `size ${value}`,
    styleFill: ({ value }) => `fill ${value}`,
    pillFormat: ({ format }) => (format === "currency" ? "money" : format),
    pillLabel: ({ label }) => `label ${label}`,
    display: () => "Display",
    clicksAndLinks: () => "Clicks and links",
    clickSaid: ({ click, page }) => (click === "select" ? "selects" : click === "filter" ? "filters the page" : click === "open" ? `opens ${page}` : "no click"),
    optionSaid: ({ option, choice }) => `${option} ${choice}`,
    optionOff: ({ option }) => `no ${option}`,
    alertsSaid: ({ n, count }) => (n === 1 ? "1 alert" : `${count} alerts`),
    axes: () => "Axes",
    axisName: ({ axis }) => AXIS_NAME[axis],
    axisWord: ({ axis }) => AXIS_WORD[axis],
    axisLeast: () => "Least",
    axisGreatest: () => "Greatest",
    axisFits: () => "Empty fits the values",
    axisZero: () => "Starts at zero",
    axisZeroName: ({ zero }) => (zero === "auto" ? "Auto" : zero === "include" ? "Always" : "Never"),
    axisZeroHelp: ({ number }) => (number ? "Auto: over its values" : "Auto: from zero; lines when near it"),
    axisTicks: () => "Ticks",
    axisTicksHelp: ({ axis }) => (axis === "measure" ? "3 unless set" : axis === "scatter" ? "4 unless set" : "Up to this many; 10 unless set"),
    axisScale: () => "Scale",
    axisScaleName: ({ shared }) => (shared ? "Left's" : "Own"),
    axisStart: () => "Start",
    axisStartHelp: () => "Empty: the first date",
    axisEnd: () => "End",
    axisEndHelp: () => "Empty: the last date",
    axisBoundsRefused: () => "Least must be under Greatest",
    axisSpanRefused: () => "Start must be before End",
};
