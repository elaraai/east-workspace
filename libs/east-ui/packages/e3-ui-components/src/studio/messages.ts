/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Every word the Studio's renderers say themselves (#996, #997, #998, #1000) —
 * ONE typed message table: the builder's toolbar, its palette and its
 * placeholders; the inspector's section heads, its fields and its controls'
 * names, its footer, and what it says with nothing selected; the page
 * library's toolbar, cards and empty states; the popovers that name a new page
 * or a template; the preview toolbar and publish popover; and what a page says
 * when it has nothing to draw. What the AUTHOR wrote — a component's name, key,
 * reads and description, a placement's title, and a project's and a page's
 * names — is data, and never passes through it.
 *
 * English is the default (`messages-en.ts`). A host overrides any subset for a subtree with
 * {@link StudioMessagesProvider}; numbers format in the locale react-aria's
 * `I18nProvider` above the app sets (the browser's otherwise).
 *
 * @packageDocumentation
 */

import { createContext, createElement, useContext, useMemo, type ReactNode } from "react";
import type { WriteWords } from "../shared/write-words.js";
import { studioMessages } from "./messages-en.js";

/**
 * The Studio's message table, with what its popovers say of their own writes ({@link WriteWords}).
 *
 * @remarks
 * Numbers — `span`, `px`, the counts, a version's number — arrive already
 * formatted for the locale; `np`, `nt` and `n` are the raw counts, for plurals.
 */
export interface StudioMessages extends WriteWords {
    /** The publish popover, where whether the page was published can't be known. */
    publishUnknown: () => string;
    /** The builder toolbar's status: never published. */
    statusDraft: () => string;
    /** Published, its draft its live layout. */
    statusLive: () => string;
    /** Published, its draft changed since. */
    statusLiveEdited: () => string;
    /** View's status while the draft has changed since the page was published (#1958): what View shows is the version last published. */
    statusPublishedEdited: () => string;
    /** A template is open. */
    statusTemplate: () => string;
    /** The publish popover's head, before the page's title, and the commit word for a template. */
    publish: () => string;
    /** The builder toolbar's Publish… button and folded menu item, which opens the publish popover. */
    publishItem: () => string;
    /** The ⋯ chip a row short of room folds Save as template, Preview and Publish into (#1229) — its accessible name. */
    more: () => string;
    /** Save as template in the ⋯ chip's menu, which opens its popover. */
    saveAsTemplateItem: () => string;
    /** The builder with no page of the project open — its heading. */
    noPageOpen: () => string;
    /** Under it, what to do. */
    noPageOpenHint: (p: { project: string; page: string }) => string;
    /** The palette's pane — its tab and its rail's name. */
    components: () => string;
    /** One component, and any other count — the palette's noun. */
    componentNoun: () => { singular: string; plural: string };
    /** One page, and any other count — the palette's noun. */
    pageNoun: () => { singular: string; plural: string };
    /** A palette card's lock. */
    logicFixed: () => string;
    /** The palette's grouping and filter facet. */
    category: () => string;
    /** The palette's tags facet. */
    tags: () => string;
    /** The palette's collections facet. */
    collections: () => string;
    /** The inspector's pane — its tab and its rail's name. */
    inspector: () => string;
    /** A placement whose component the surface does not list — its heading. */
    noComponent: (p: { key: string }) => string;
    /** Under it. */
    noComponentHint: () => string;
    /** A placement whose key two listed components share — its heading. */
    twoComponents: (p: { key: string }) => string;
    /** Under it. */
    twoComponentsHint: () => string;
    /** A visual whose source the surface does not list — its heading. */
    noSource: (p: { key: string }) => string;
    /** Under it. */
    noSourceHint: () => string;
    /** A visual with a well it needs empty (#1670) — its heading. */
    wellsEmpty: () => string;
    /** A well it needs, in the checklist under it, by its label — `A number in Values`; `value` when a value fills it (#1672). */
    wellNeeded: (p: { label: string; value: boolean }) => string;
    /** What that checklist has done: its source is chosen. */
    sourcePicked: () => string;
    /** A visual reading a field its source does not have — the words before the field's name: `Orders has no field`. */
    noField: (p: { source: string }) => string;
    /** Under it, the link that opens the visual's fields. */
    pickAnotherField: () => string;
    /** A tile's meta while its answer is awaited. */
    metaLoading: () => string;
    /** A tile's meta while a field it reads is missing. */
    metaNeedsField: () => string;
    /** A tile's meta: what it groups by — `by week`. */
    metaBy: (p: { by: string }) => string;
    /** A tile's meta: what it holds of how many — `7 of 46`; both are formatted. */
    metaShown: (p: { shown: string; of: string }) => string;
    /** A visual with a value over another period, over a source with no date range to move the page's window along — its heading. */
    noRange: (p: { source: string }) => string;
    /** Under it. */
    noRangeHint: () => string;
    /** A visual with a value over another period, on a page with no date window — its heading. */
    needsWindow: (p: { source: string }) => string;
    /** Under it. */
    needsWindowHint: () => string;
    /** The page's filters — the rail's name, and its folded chip's. */
    filters: () => string;
    /**
     * The page's starting filters (#1673): what every reader of it starts with — the caption of their rail over the
     * builder's canvas, its folded chip's word, their session's name in its banners, and their row in the publish
     * preview's change list.
     */
    startingFilters: () => string;
    /** On the caption's hover: what they are. */
    startingFiltersHint: () => string;
    /** A starting filter added, as its step is named in the history. */
    addStartingFilter: () => string;
    /** A starting filter changed, as its step is named in the history. */
    changeStartingFilter: () => string;
    /** A starting filter removed, as its step is named in the history. */
    removeStartingFilter: () => string;
    /** Every starting filter removed, as its step is named in the history. */
    clearStartingFilters: () => string;
    /** How many filters narrow the page, as the rail's folded chip says it. */
    filtersSet: (p: { n: number; count: string }) => string;
    /** A filter's editor's head: the source it is on. */
    filterOf: (p: { source: string }) => string;
    /** A new filter's editor's head, where the page's visuals read one source: the source it will be on. */
    addFilterOf: (p: { source: string }) => string;
    /** The source a new filter is on — the chooser's label. */
    filterSource: () => string;
    /** A filter on a source the page no longer lists, in its editor. */
    filterSourceGone: (p: { source: string }) => string;
    /** The Configure tab's Filter field: a visual's own filter, the condition its rows pass before the page's filters (ruled 19 November 2026). */
    ownFilter: () => string;
    /** Under it: what it narrows, and when. */
    ownFilterHint: () => string;
    /** Takes a visual's own filter off. */
    removeFilter: () => string;
    /** A follower's tag on the builder's canvas: the visual it follows (LNK-4). */
    followsLeader: (p: { leader: string }) => string;
    /** A leader's tag on the builder's canvas: how many visuals follow it; `count` is formatted. */
    leads: (p: { count: string }) => string;
    /** A follower's tag with nothing selected on its leader (LNK-5). */
    followNothing: () => string;
    /** A follower's tag when its leader is no longer on the page (LNK-5). */
    followRemoved: () => string;
    /** Plain label for a removed leader inside the Match hint when the leader is gone (`Removed visual`). */
    removedVisual: () => string;
    /** What a follower's tag names for assistive technology: the visual it follows, and what is selected. */
    followsName: (p: { leader: string; selected: string }) => string;
    /** A follower that asks for a pick, with nothing selected: its title, naming the leader's field and the leader (LNK-5). */
    followPrompt: (p: { field: string; leader: string }) => string;
    /** Under it: what the follower then shows, named by what it draws — `This chart shows the machine you select.` */
    followPromptHint: (p: { field: string; view: "kpi" | "chart" | "table" | "list" | "deck" }) => string;
    /** The Configure tab's Follows field: the visual a visual follows (LNK-3). */
    follows: () => string;
    /** Its choice for following none. */
    followsNothing: () => string;
    /** Its chooser's head: the visuals a visual may follow. */
    followsLeaders: () => string;
    /** Its chooser's search, while empty. */
    followsFind: () => string;
    /** Under the field while it follows none: what following does. */
    followsHint: () => string;
    /** A leader its chooser refuses: following it would make a cycle (LNK-3). */
    followsCycle: () => string;
    /** A leader, as its chooser's line says it: what it draws, and its source. */
    followsLine: (p: { view: string; source: string }) => string;
    /** The match's field: the leader's field against this visual's. */
    match: () => string;
    /** The leader's field's picker's name. */
    matchFrom: (p: { leader: string }) => string;
    /** This visual's field's picker's name. */
    matchTo: () => string;
    /** Under the match: the two fields, each with its source — `Assets' Machine against Telemetry's Machine id.` */
    matchHint: (p: { leaderSource: string; from: string; source: string; to: string }) => string;
    /** A field refused in Match because its kind differs from the leader's field — `Cannot match Ticket with Day`. */
    matchIncompatible: (p: { from: string; field: string }) => string;
    /** What a follower shows with nothing selected: the field's name, and its two choices (LNK-5). */
    followEmpty: () => string;
    followAll: () => string;
    followAsk: () => string;
    /** Takes the link off. */
    stopFollowing: () => string;
    /** A leader's action on its tile's frame: a new chart on the next row, on its source, already following it (LNK-8). */
    addLinked: () => string;
    /** Starts linking on the canvas: a visual's action on its tile's frame, and the Follows block's button (LNK-6). */
    linkOnCanvas: () => string;
    /** The banner while a leader is picked: what to do, naming the visual being linked. */
    linkPick: (p: { follower: string }) => string;
    /** Under it: which visuals can be picked, and how to leave. */
    linkPickHint: () => string;
    /** A click on a visual that follows the one being linked: why it is refused (LNK-3). */
    linkCycle: (p: { leader: string }) => string;
    /** A click on a placement whose clicks tell no field: why it cannot lead. */
    linkNothing: (p: { leader: string }) => string;
    /** The link's popover's head (LNK-7). */
    linkFollow: (p: { leader: string }) => string;
    /** Over its fields: the leader's field, which one of this visual's matches. */
    linkMatch: (p: { leader: string; from: string }) => string;
    /** Under them, where the two read different sources: how the match was made. */
    linkByName: (p: { follower: string; source: string; leader: string; leaderSource: string }) => string;
    /** Under them, where the leader's click was not select: what linking switches. */
    linkSwitches: (p: { leader: string; click: "filter" | "open" | "none" | "select" }) => string;
    /** Its button. */
    link: () => string;
    /** A follower that asks for a pick whose leader is no longer on the page: its title. */
    followGone: () => string;
    /** Under it. */
    followGoneHint: () => string;
    /** A visual that read no rows — where its value would be. */
    noData: () => string;
    /**
     * Under it, why (#1673): what emptied it — its own filter, the page's filters on its source and what it follows,
     * each in words — after its source's rows, named mid-sentence: `No orders for region is NSW · units is less than 0`;
     * with none, that its source has no rows: `Orders has no rows`.
     */
    noDataReason: (p: { rows: string; source: string; causes: readonly string[] }) => string;
    /** A visual whose source could not be read — the banner's title. */
    sourceError: (p: { source: string }) => string;
    /** The banner's action, which asks the visual's programs again. */
    retry: () => string;
    /** A visual's answer, before it is drawn — `12 groups from 340 rows`. */
    answerGroups: (p: { n: number; groups: string; nr: number; rows: string }) => string;
    /** A visual whose query stopped before it answered: out of time, too large, or needing a platform function. */
    answerStopped: () => string;
    /**
     * A visual's value with no label of its own, named by what it measures (#1671): a count by its source's name
     * (`Orders`), a field's sum by the field's label, `Average margin`, `Lowest units`, `Highest units`, `Different
     * customers`, `Revenue per unit`. `of` is a count's source's name or its field's label, `ofs` the label in the
     * plural, `per` a ratio's second field's label in the singular — each in the case it takes mid-sentence.
     */
    valueName: (p: { measure: "count" | "sum" | "mean" | "min" | "max" | "distinct" | "ratio"; of: string; ofs: string; per: string }) => string;
    /**
     * What a KPI's change is against, with what it was — `vs year ago 10.76`, `vs previous period 49`; a compare over the
     * same period by its name, mid-sentence — `vs average revenue 70`.
     */
    changeAgainst: (p: { period: "current" | "previous" | "year_ago"; name: string; value: string }) => string;
    /** A KPI's trend's bucket, after what its change is against — `by month`; `unit` is {@link StudioMessages.bucketWord}'s. */
    trendBy: (p: { unit: string }) => string;
    /** After what a KPI's change is against, when less is better. */
    lowerBetter: () => string;
    /** A ratio's unit, beside its number — `AUD/unit`: what it is of, per one of what it is per, mid-sentence and in the singular. */
    unitPer: (p: { unit: string; per: string }) => string;
    /** How far a KPI stands from its goal — `0.66M to go`, `300 over`. */
    goalGap: (p: { gap: string; over: boolean }) => string;
    /** How far a KPI is to its goal, beside its progress — `85% of goal 4.50M`. */
    goalShare: (p: { share: string; goal: string }) => string;
    /** A KPI's goal with no share to say of it — `Goal 0`. */
    goalOf: (p: { goal: string }) => string;
    /** A chart's goal line's label, inside the plot over the line — `goal 450k`. */
    goalLabel: (p: { goal: string }) => string;
    /** The rest of a group past its first N, with how many it holds — `Other 41`; `n` is formatted. */
    otherCount: (p: { n: string }) => string;
    /** A combo's series read against its right axis, as the legend names it — `Revenue per unit · right`. */
    rightAxis: (p: { name: string }) => string;
    /** A combo's split series, as the legend names one value of it — `Units · predicted` (#1873). */
    seriesSplitName: (p: { name: string; value: string }) => string;
    /** A legend row whose series drew no point, on hover — `No values`. */
    chartNoValues: () => string;
    /** What a scatter's axes are, over its plot — `x units · y revenue per unit, AUD/unit`; each name mid-sentence, a unit where its value has one. */
    scatterCaption: (p: { x: string; xUnit?: string | undefined; y: string; yUnit?: string | undefined }) => string;
    /** Under a pie's legend, what its values are — `AUD · share of 3.84M`; with no unit, `share of 1,284`. */
    pieNote: (p: { unit?: string | undefined; total: string }) => string;
    /** Under a donut's total, what it is — `units · total`. */
    pieCaption: (p: { unit: string }) => string;
    /** A quarter on an axis whose buckets are all of one year — `Q3`. */
    quarterShort: (p: { quarter: number }) => string;
    /** A visual's name made from its wells (TIL-1) — `Revenue by month`; `value` is its value's name, `by` what it groups by, mid-sentence. */
    visualName: (p: { value: string; by: string }) => string;
    /** A summary's two groups, in its name — `region and category`. */
    groupsBoth: (p: { first: string; second: string }) => string;
    /** A pivot's row group and column group, in its name — `region · month`. */
    groupsCross: (p: { rows: string; columns: string }) => string;
    /** A combo's first two series, in its name — `Units and revenue per unit`; `second` is mid-sentence. */
    valuesBoth: (p: { first: string; second: string }) => string;
    /** What a scatter's points or a list's rows stand for, as its name — `Customers`; `items` is the field's label in the plural, mid-sentence. */
    itemsName: (p: { items: string }) => string;
    /** A date bucket's unit, mid-sentence — `month`. */
    bucketWord: (p: { unit: "hour" | "day" | "week" | "month" | "quarter" | "year" }) => string;
    /** The tile menu's chip — its accessible name (TIL-2). */
    visualMenu: () => string;
    /** The tile menu's item that shows the visual's rows in the drawer. */
    showRows: () => string;
    /** The tile menu's item, and the drawer's action, that downloads the rows as CSV. */
    exportCsv: () => string;
    /** The inspector's tab that edits what the selected placement holds (#1672). */
    configure: () => string;
    /** The palette's grouping by who configures a card: the operator, or its developer (#1672). */
    configuredBy: () => string;
    /** The palette's group of visuals, which the operator configures. */
    paletteVisuals: () => string;
    /** The palette's group of components, built by developers. */
    paletteDevelopers: () => string;
    /** A visual card's category, under the palette's Category grouping. */
    visualsCategory: () => string;
    /** The palette's text block card. */
    textCard: () => string;
    /** A text block's heading field, in its Configure tab. */
    textHeading: () => string;
    /** A text block's body field. */
    textBody: () => string;
    /** What a text block dropped from the palette says until it is written. */
    newText: () => string;
    /** A visual's source part, and its picker's name. */
    source: () => string;
    /** The source picker's search. */
    findSource: () => string;
    /** The source picker's one section. */
    sourcesListed: () => string;
    /** A visual's kind segments' name. */
    kind: () => string;
    /** A visual's options part. */
    options: () => string;
    /** A visual's On click part. */
    onClick: () => string;
    /** What a click on a visual does, as its segment says it. */
    clickName: (p: { click: "select" | "filter" | "open" | "none" }) => string;
    /** The page an Open a page click opens — its picker's name. */
    pageToOpen: () => string;
    /** The page picker's search. */
    findPage: () => string;
    /** An option set to a value its kind does not take. */
    cannotSet: (p: { label: string }) => string;
    /** A visual's wells' part — its name, for the keyboard. */
    wells: () => string;
    /** An empty single well's slot, and a list well's add slot — `Add a value`; `value` when a value fills it (EDT-3). */
    addToWell: (p: { value: boolean }) => string;
    /** The field chooser's search, and the Fields list's. */
    findField: () => string;
    /** The groups fields are listed in: what a visual groups by, and numbers — `Dimensions`, `Numbers`. */
    fieldGroup: (p: { numbers: boolean }) => string;
    /** The Fields list's grouping. */
    fieldKind: () => string;
    /** The Fields part's eyebrow. */
    fields: () => string;
    /** One field, and any other count — the Fields list's noun. */
    fieldNoun: () => { singular: string; plural: string };
    /** A field a well holds, as the Fields list marks it (EDT-3). */
    fieldInUse: () => string;
    /** The Fields part's label — `Orders fields`. */
    fieldsOf: (p: { source: string }) => string;
    /** Under the Fields list, what to do with one. */
    dragFields: () => string;
    /** The Fields list with none its search leaves. */
    noFieldFound: () => string;
    /** Under the view's segments. */
    viewHint: () => string;
    /** Under a chart's kinds, what the chosen one is for — `Column · categories or periods side by side`; a kind it has no words for, its name alone. */
    kindHint: (p: { label: string; kind: string }) => string;
    /** A well's empty place while a field it takes is dragged over it — `Drop Region on Split by`. */
    dropOn: (p: { field: string; well: string }) => string;
    /** A click that opens a page, as its select says it — `Open Region detail`. */
    openPage: (p: { page: string }) => string;
    /** Under the On click select while a click opens a page. */
    clickOpens: () => string;
    /** A group pill's first N, after its name — `top 2 + Other`. */
    pillTop: (p: { top: string }) => string;
    /** A group pill's first N when no Other row is drawn (List, Deck) — `top 10` (#1963). */
    pillTopOnly: (p: { top: string }) => string;
    /** A visual tile's header indicator when it has its own filter (`D-40`, #1963). */
    filteredTag: () => string;
    /** Tooltip for a visual tile's own filter indicator — `Filtered: status is returned` (#1963). */
    filteredBy: (p: { filter: string }) => string;
    /** Annotation under a follower KPI showing `no data` for a selected pick — `No value for T-1001` (#1963). */
    noValueFor: (p: { pick: string }) => string;
    /** A pill's name and what it is set to, which open its menu — `Edit Revenue`. */
    editPill: (p: { label: string }) => string;
    /** A pill's remove — `Remove Revenue from Values`. */
    removeFromWell: (p: { label: string; well: string }) => string;
    /** Clearing a required single value well resets it to row count — `Reset Value to Count`. */
    resetToCount: (p: { well: string }) => string;
    /** A list well's pill's grip — `Move Revenue`; ⌥↑ and ⌥↓ move it too. */
    movePill: (p: { label: string }) => string;
    /** A pill's field, which opens the field chooser to change it — `Change Revenue`. */
    changeField: (p: { label: string }) => string;
    /** Under a well, a pill whose field its source does not have (MOD-5). */
    wellMissing: (p: { source: string; field: string }) => string;
    /** Under a combo's series well, a band pill whose High field is not set (#1873). */
    wellNeedsHigh: (p: { name: string }) => string;
    /** Under a well a list is held to one pill by, while the list holds more (CHT-2) — `Split by takes the first value only`. */
    wellTakesFirst: (p: { well: string }) => string;
    /** The drag's caption over a well that takes the field — `Add Region to X axis`. */
    dropInto: (p: { field: string; well: string }) => string;
    /** Over a well that does not — `Trend cannot take Region`. */
    dropRefused: (p: { field: string; well: string }) => string;
    /** Over a list well that is full — `Values takes no more`. */
    wellFull: (p: { well: string }) => string;
    /** A value pill's aggregate, as its chip and its menu name it (EDT-6) — `Sum`; a ratio's by what it is per — `Per unit`. */
    aggregate: (p: { measure: "count" | "sum" | "mean" | "min" | "max" | "distinct" | "ratio"; per: string }) => string;
    /** The value pill menu's aggregates' name. */
    aggregates: () => string;
    /** The value pill menu's choice of a ratio, which asks for the field it is per. */
    perAnother: () => string;
    /** The ratio's field chooser's head. */
    perField: () => string;
    /** Offered on a bare Count pill so its operator can switch to a field's measures without deleting it. */
    chooseField: () => string;
    /** A value's period — the value pill menu's segments. */
    period: () => string;
    /** A period, as its segment says it. */
    periodName: (p: { period: "current" | "previous" | "year_ago" }) => string;
    /** A value's goal. */
    goal: () => string;
    /** Which way a value is better. */
    better: () => string;
    /** A way it is better, as its segment says it. */
    betterName: (p: { better: "higher" | "lower" }) => string;
    /** A value's own label, in place of its name. */
    valueLabel: () => string;
    /** How a value's numbers are shown — the value pill menu's select. */
    format: () => string;
    /** A format, as its segment says it — each short enough for four to stand side by side: as its field's, or one of its own. */
    formatName: (p: { format: "auto" | "number" | "percent" | "currency" }) => string;
    /** What Auto is, under the format's segments. */
    formatHelp: () => string;
    /** A currency format's code. */
    currencyCode: () => string;
    /** Why a currency's code is refused: it is three letters. */
    currencyCodeNeeded: () => string;
    /** The axis a combo's series is drawn against — the series menu's segments. */
    axis: () => string;
    /** A side, as its segment says it. */
    axisSide: (p: { right: boolean }) => string;
    /** A combo series' mark — the series menu's segments (#1873). */
    seriesDrawAs: () => string;
    /** A mark, as its segment tooltip and a series pill's chip say it — `Line`, `Band`. */
    seriesMark: (p: { mark: "line" | "line_points" | "points" | "area" | "column" | "band" }) => string;
    /** Under Draw as, what the chosen mark draws. */
    seriesMarkHint: (p: { mark: "line" | "line_points" | "points" | "area" | "column" | "band" }) => string;
    /** A band series' upper value field. */
    seriesHigh: () => string;
    /** Its picker's words while no High field is picked. */
    seriesHighPick: () => string;
    /** Under High while unset: a band draws nothing until High is set. */
    seriesHighHint: () => string;
    /** Whether a combo series appears in the chart's legend. */
    seriesInLegend: () => string;
    /** A combo series' style section head. */
    seriesStyle: () => string;
    /** A series' colour field. */
    seriesColor: () => string;
    /** The automatic colour swatch: `Auto` on a series, `As the series` on a split value. */
    seriesColorAuto: (p: { inherited: boolean }) => string;
    /** One of the five series colour swatches — `Series 1`. */
    seriesColorSwatch: (p: { index: number }) => string;
    /** A custom colour carried from a seed — `Custom (#336699)`. */
    seriesColorCustom: (p: { color: string }) => string;
    /** A line's dash field. */
    seriesDash: () => string;
    /** A dash choice, as its segment or select says it. */
    seriesDashName: (p: { dash: "inherit" | "solid" | "dashed" | "dotted" }) => string;
    /** A stroke width field. */
    seriesWidth: () => string;
    /** A curve shape field. */
    seriesCurve: () => string;
    /** A curve choice, as its select says it. */
    seriesCurveName: (p: { curve: "inherit" | "smooth" | "straight" | "step_before" | "step_after" }) => string;
    /** A series' overall opacity field. */
    seriesOpacity: () => string;
    /** A scatter series' point radius field. */
    seriesSize: () => string;
    /** An area or band series' fill opacity field. */
    seriesFill: () => string;
    /** Why a numeric style edit outside its bounds is refused. */
    seriesRangeRefused: (p: { field: "width" | "opacity" | "size" | "fill" }) => string;
    /** A combo series' split field. */
    seriesSplitBy: () => string;
    /** The unsplit choice in Split by. */
    seriesSplitNone: () => string;
    /** A split series' picker of its values past the six unstyled rows it lists (#1961): its words, and its search. */
    seriesSplitFindValue: () => string;
    /** That picker's section of the values from the field's cases or summary. */
    seriesSplitValues: () => string;
    /** Under Split by while no values are known yet. */
    seriesSplitNoValues: () => string;
    /** A series pill's right-axis note — `right`. */
    pillRightAxis: () => string;
    /** A series pill's dash note — `dashed`, `dotted`. */
    pillDash: (p: { dash: "dashed" | "dotted" }) => string;
    /** A series pill's split note — `split by Kind`. */
    pillSplitBy: (p: { field: string }) => string;
    /** A band pill's missing High note — `needs high`. */
    pillNeedsHigh: () => string;
    /** A series pill's note where it, or some of its split values, drew nothing — `no values for predicted`. */
    pillNoValues: (p: { values: readonly string[] }) => string;
    /** A value pill's goal, after its name — `goal 450k`. */
    pillGoal: (p: { goal: string }) => string;
    /** A value pill's period other than the page's, after its name — `year ago`. */
    pillPeriod: (p: { period: "previous" | "year_ago" }) => string;
    /** A group's bucket — the group pill popover's segments (EDT-7). */
    bucket: () => string;
    /** A bucket, as its segment and a group pill's chip say it — `Month`. */
    bucketName: (p: { unit: "auto" | "hour" | "day" | "week" | "month" | "quarter" | "year" }) => string;
    /** A group's order. */
    order: () => string;
    /** An order, as its segment and a group pill's chip say it — `Time order` for a date's own. */
    orderName: (p: { sort: "natural" | "high" | "low" | "label"; date: boolean }) => string;
    /** How many groups a visual keeps, the rest folding into Other. */
    keepFirst: () => string;
    /** Under it, what its empty box keeps. */
    keepFirstHelp: () => string;
    /** The rest of a group past its first N, folded. */
    other: () => string;
    /** A quarter, as a chart's axis or a table's row names its bucket — `Q3 2026`. */
    quarterOf: (p: { quarter: number; year: string }) => string;
    /** A visual that shows some of its groups — `Showing 500 of 1,240 groups`. */
    groupsShown: (p: { shown: string; of: string; n: number }) => string;
    /** A page of a records table — `Showing 1–50 of 1,284`. */
    rowsShown: (p: { first: string; last: string; of: string }) => string;
    /** A records column's header with its field's unit — `Revenue AUD`. */
    columnUnit: (p: { label: string; unit: string }) => string;
    /** The Show rows popover's head: whose rows they are — `Rows · Revenue by region`. */
    rowsOf: (p: { name: string }) => string;
    /** At its foot, how many rows there are — `1,284 rows`. */
    rowsCount: (p: { n: number; count: string }) => string;
    /** An export that could not be made — its banner's title. */
    exportFailed: () => string;
    /** The banner's action, which puts it away. */
    dismiss: () => string;
    /** A summary's total row's label. */
    totalRow: () => string;
    /** A cell, a point or a value with none to show. */
    noValue: () => string;
    /** What made a total, before it in a summary's total row (TBL-2) — `sum`, `average`, `ratio`. */
    measureWord: (p: { measure: "count" | "sum" | "mean" | "min" | "max" | "distinct" | "ratio" }) => string;
    /** A cell on the wrong side of its value's goal, as its mark names it (TBL-3) — `below goal`; `above goal` where less is better. */
    goalMissed: (p: { over: boolean }) => string;
    /** A summary's label column's header, its groups — `Region · category`; `second` is mid-sentence. */
    labelHeader: (p: { first: string; second?: string | undefined }) => string;
    /** A pivot's heat legend's top step — `≥ 1,200`. */
    heatTop: (p: { from: string }) => string;
    /** A pivot's heat legend's step — `400–800`. */
    heatStep: (p: { from: string; to: string }) => string;
    /** A page whose live version is asked for before it is published — its heading. */
    notPublished: (p: { page: string }) => string;
    /** Under it. */
    notPublishedHint: () => string;
    /** A page the record does not hold — its heading. */
    noPage: (p: { page: string }) => string;
    /** Under it. */
    noPageHint: (p: { project: string }) => string;
    /** A page library's card of a layout that places nothing — what it places. */
    blankSummary: () => string;
    /** A page library's card's count of placements — `3 components`. */
    placements: (p: { n: number; count: string }) => string;
    /** A page library's card's foot: its project, and its count of placements — `Ops console · 3 components`. */
    entryByline: (p: { project: string; placements: string }) => string;
    /** A page's card's action. */
    openInBuilder: () => string;
    /** A template's card's action, which starts a new page from it. */
    startFromTemplate: () => string;
    /** The mark on the card of the page open in the builder. */
    openNow: () => string;
    /**
     * A page's card's action where the page library shows the page in its own frame (east-workspace#1893): it opens the
     * page to read. Its arrow is the card's own mark, never part of its words.
     */
    openAction: () => string;
    /** A template's card's action there, which starts a new page from it. */
    startPageAction: () => string;
    /** A card's action's accessible name: the action, and its card — `Open Regional rollup`. */
    cardActionOf: (p: { action: string; title: string }) => string;
    /** A card's Edit, named for its card — `Edit Regional rollup`. */
    editOf: (p: { title: string }) => string;
    /** A card's More, named for its card — `More for Regional rollup`. */
    moreFor: (p: { title: string }) => string;
    /** Back to library: the first of the toolbar where the page library shows a page, or the builder, in its own frame. */
    backToLibrary: () => string;
    /** Back to the source page that opened this page on click (`Back to Every visual`). */
    backToPage: (p: { page: string }) => string;
    /** Banner title when the open page with unsaved edits was deleted in another tab (`{title} was deleted`). */
    pageDeletedElsewhere: (p: { title: string }) => string;
    /** Banner description explaining unsaved edits are preserved and can be saved as a new page or discarded. */
    pageDeletedElsewhereHint: () => string;
    /** Action to recreate a page that was deleted elsewhere with the tab's unsaved edits (`Save as new page`). */
    saveAsNewPage: () => string;
    /** Action to discard unsaved edits after a page was deleted elsewhere (`Discard`). */
    discardEdits: () => string;
    /** View · Edit — the switch's name, for the keyboard. */
    viewOrEdit: () => string;
    /** The switch's View: the page as its readers see it. */
    viewPage: () => string;
    /** The switch's View while the draft has changed since the page was published (#1958): the version last published. */
    viewPublished: () => string;
    /** Its tooltip: what it shows, and when the draft's changes show there. */
    viewPublishedHint: () => string;
    /** The switch's Edit — the page in the builder — a card's Edit, and the action of the card of a page never published. */
    editPage: () => string;
    /** Edit's name while changes wait unsaved — `Edit, 3 unsaved changes`; `count` is formatted. */
    editUnsaved: (p: { n: number; count: string }) => string;
    /** A page shown in the library's frame, as its toolbar's landmark names it. */
    pageFrame: () => string;
    /** The frame while the page it shows is read. */
    pageLoading: () => string;
    /** A page that could not be read — its banner's title. */
    pageUnread: () => string;
    /** More's Duplicate…, which names a copy. */
    duplicateItem: () => string;
    /** More's Delete…, which asks first. */
    deleteItem: () => string;
    /** The copy's popover's head, before the entry's title, and its commit — `Duplicate`. */
    duplicate: () => string;
    /** The name a copy is offered — `Regional rollup copy`. */
    copyNameFor: (p: { title: string }) => string;
    /** Under the copy's name: what it copies, and how the copy starts. */
    copyHint: (p: { template: boolean }) => string;
    /** A delete's question's head: what cannot be undone. */
    cannotUndo: () => string;
    /** What a delete asks — `Delete Overview?`. */
    deleteAsk: (p: { title: string }) => string;
    /** What goes with a published page — `Readers lose it now, with its live version, v3.`; `version` is `v3`, as {@link StudioMessages.version} says it. */
    deleteLive: (p: { version: string }) => string;
    /**
     * What else goes with a page, each named only where the page has it: a draft ahead of its live version, changes
     * waiting unsaved, and alerts — `Its draft, 3 unsaved changes and its 2 alerts go too.`; `undefined` where it has
     * none of them. The counts arrive formatted beside their numbers.
     */
    deleteAlso: (p: { draft: boolean; unsaved: number; unsavedCount: string; alerts: number; alertsCount: string }) => string | undefined;
    /** A published page's last sentence: what a visual that opens it will show. */
    deleteOpens: () => string;
    /** A page never published: no reader loses it. */
    deleteNeverPublished: () => string;
    /** A template: what the pages started from it keep. */
    deleteTemplateKeeps: () => string;
    /** A delete's verb — `Delete page`, `Delete template`. */
    deleteVerb: (p: { template: boolean }) => string;
    /** The library's notice once it is deleted — `Overview deleted.`. */
    deleted: (p: { title: string }) => string;
    /** A delete that met a newer save — its refusal: nothing was deleted. */
    deleteConflict: (p: { title: string }) => string;
    /** The library's notice where a deleted page's alerts could not be deleted with it; `why` is the record's words. */
    alertsKept: (p: { title: string; why: string }) => string;
    /** The inspector's selection block — its eyebrow. */
    selectedComponent: () => string;
    /** Its eyebrow while a visual is selected. */
    selectedVisual: () => string;
    /** Its eyebrow while a text block is selected. */
    selectedText: () => string;
    /** Its eyebrow while a group is selected (#1962). */
    selectedGroup: () => string;
    /** The eyebrow over a visual's view. */
    view: () => string;
    /** The Data block's eyebrow. */
    data: () => string;
    /** A component whose code reads no dataset. */
    readsNothing: () => string;
    /** The Configuration block's eyebrow. */
    configuration: () => string;
    /** Beside it, what the lock says. */
    fixedByDeveloper: () => string;
    /** A component with no description. */
    noDescription: () => string;
    /** The Layout block's eyebrow. */
    layout: () => string;
    /** The Within row's label: the groups a placement sits in, outermost first (#1962). */
    within: () => string;
    /** The Within row of a placement that sits on the page itself, in no group. */
    withinPage: () => string;
    /** The width's label. */
    width: () => string;
    /** The height's label. */
    height: () => string;
    /** A size that is a share of its group's room. */
    sizeShare: () => string;
    /** A size fixed in px. */
    sizeFixed: () => string;
    /** A size that is its content's own. */
    sizeContent: () => string;
    /** A size that is the room left. */
    sizeFill: () => string;
    /** A share, as its amount field shows it — `33%`. */
    percent: (p: { percent: string }) => string;
    /** A size in px — `320 px`. */
    px: (p: { px: string }) => string;
    /** A phone's size stepper's minus button. */
    decreaseSize: (p: { axis: "width" | "height" }) => string;
    /** A phone's size stepper's plus button. */
    increaseSize: (p: { axis: "width" | "height" }) => string;
    /** Under a fixed width: a screen too narrow takes it down. */
    fixedWidthNote: () => string;
    /** Under a fixed height: a screen too short takes it down. */
    fixedHeightNote: () => string;
    /** The Arrangement row's label: the way a group lays out its placements. */
    arrangement: () => string;
    /** A group laying out its placements side by side. */
    across: () => string;
    /** A group laying out its placements one under another. */
    down: () => string;
    /** The button that makes a group's shares equal. */
    equalShares: () => string;
    /** Under the Arrangement row while a tile is selected: why its controls are disabled. */
    arrangementGroupOnly: () => string;
    /** A group laying out across, as its tile on the canvas names it. */
    groupRow: () => string;
    /** A group laying out down, as its tile on the canvas names it. */
    groupColumn: () => string;
    /** A group's tile's meta on the canvas — how many placements it lays out, and which way: `3 across`. */
    groupMeta: (p: { n: number; count: string; across: boolean }) => string;
    /** The inspector's footer. */
    published: () => string;
    /** The inspector with nothing selected — its heading. */
    nothingSelected: () => string;
    /** Under it, what to do. */
    nothingSelectedHint: () => string;
    /** The page library's frame, as its toolbar's landmark names it. */
    pageLibrary: () => string;
    /** Pages · Templates — the switch's name, for the keyboard. */
    libraryView: () => string;
    /** One template, and any other count — what the rail counts the templates in. */
    templateNoun: () => { singular: string; plural: string };
    /** The page library with no page: its heading, and under it what to do. */
    noPages: () => string;
    noPagesHint: () => string;
    /** The page library with no template. */
    noTemplates: () => string;
    noTemplatesHint: () => string;
    /** The rail's choices leaving the view no card — `No pages match the filters`. */
    noneMatch: (p: { templates: boolean }) => string;
    /** Under it. */
    noneMatchHint: (p: { templates: boolean }) => string;
    /** A view whose source the slice scopes to another kind of entry, or to more than its own — said in the page library's place (east-workspace#1779). */
    sourceKind: (p: { templates: boolean }) => string;
    /** Under it: the scope to give the source. */
    sourceKindHint: (p: { templates: boolean }) => string;
    /** New page, while the rail has chosen one project — `New page in Ops console`. */
    newPageIn: (p: { project: string }) => string;
    /** New page, folded, and its popover's head. */
    newPage: () => string;
    /** The palette's Pages tab, and the page library's Pages view. */
    pages: () => string;
    /** A page live as it stands — the palette's status. */
    live: () => string;
    /** A page drafted since, or never published — the palette's status. */
    draft: () => string;
    /** The page library's Templates view. */
    templates: () => string;
    /** The New page popover's name field. */
    pageName: () => string;
    /** Under it, while it is empty. */
    pageNameMissing: () => string;
    /** The New page popover's project field. */
    pageProject: () => string;
    /** A new page with no project, refused as it is made. */
    pageProjectMissing: () => string;
    /** Under the New page popover's tags. */
    pageTagsHelp: () => string;
    /** In the New page popover, the layout the page starts with — `Starts from Summary.`; with no template, a blank grid. */
    startsFrom: (p: { template?: string | undefined }) => string;
    /** The New page popover's commit. */
    createPage: () => string;
    /** A popover's cancel. */
    cancel: () => string;
    /** A name the project holds already. */
    nameTaken: (p: { name: string }) => string;
    /** The builder toolbar's Save as template, and its popover's head. */
    saveAsTemplate: () => string;
    /** Its popover's name field. */
    templateName: () => string;
    /** Under it, while it is empty. */
    templateNameMissing: () => string;
    /** Its popover's commit. */
    saveTemplate: () => string;
    /** The name it offers — `Overview template`. */
    templateNameFor: (p: { page: string }) => string;
    /** Why it is disabled while a template is open. */
    templateOpen: () => string;
    /** Hint shown in Save as template popover when unsaved edits exist on screen. */
    saveTemplateUnsaved: () => string;
    /** The publish preview's bar — `● Preview`. */
    preview: () => string;
    /** The device strip's accessible name. */
    devices: () => string;
    /** The device the page is drawn for. */
    device: (p: { device: "desktop" | "tablet" | "mobile" }) => string;
    /** The preview toolbar's button back to the editing canvas. */
    exitPreview: () => string;
    /** The preview shown in the builder's frame, as its toolbar's landmark names it. */
    previewFrame: () => string;
    /** Back to the builder. */
    exit: () => string;
    /** Where the page stands, on the preview's rail, while there is something to publish. */
    readyToPublish: () => string;
    /** Where the page stands while it is live as it stands. */
    upToDate: () => string;
    /** Where it stands while a template is open. */
    templateNotPublished: () => string;
    /** A version — `v4`. */
    version: (p: { version: string }) => string;
    /** After the live version, under where the page stands — `v4 live`. */
    liveVersion: () => string;
    /** After a template's name, under where it stands. */
    templateKind: () => string;
    /** How many changes — the rail's toggle of the change list, the list's name — `3 changes since v3`. */
    changesSince: (p: { n: number; count: string; version: string }) => string;
    /** How many changes on a first publish — `3 changes · first version`. */
    changesFirst: (p: { n: number; count: string }) => string;
    /** How many changes while nothing changed — `No changes since v4`. */
    noChangesSince: (p: { version: string }) => string;
    /** A change's verb, before the placement's name — `Added`, `Resized` — or the page's starting filters' — `Changed`. */
    changeVerb: (p: { change: "filters" | "added" | "removed" | "moved" | "resized" | "retitled" | "configured" }) => string;
    /** The publish popover's Apply. */
    saveAsDraft: () => string;
    /** The publish popover's commit button — `Publish v4`; for a template, `Publish`. */
    publishTo: (p: { version?: string | undefined }) => string;
    /** A phone's Components tab: what to do. */
    phoneComponentsIntro: () => string;
    /** A phone's Pages tab: what to do. */
    phonePagesIntro: () => string;
    /** A card's line once its component is on the page. */
    phoneOnPage: () => string;
    /** A phone's inspector's one tab. */
    phoneDetails: () => string;
    /** The inspector's Move. */
    phoneMove: () => string;
    /** Nothing selected on a phone: first. */
    phoneNothingFirst: () => string;
    /** Then. */
    phoneNothingThen: () => string;
    /** Save as template's help line on a phone. */
    phoneTemplateHelp: (p: { project: string; page: string }) => string;
    /** Back to the builder, from a phone's preview. */
    phoneBack: () => string;
    /** A phone's preview's Page tab. */
    phonePage: () => string;
    /** A phone's preview's Changes tab. */
    phoneChanges: () => string;
    /** Under Tablet or Desktop — `Desktop · 1,440 px · the layout, each tile by name`. */
    phoneWireCaption: (p: { device: string; px: string }) => string;
    /** A visual's bell — its accessible name, and its alerts' popover's head (#1674): `Alerts · Revenue by region`. */
    alertsOf: (p: { name: string }) => string;
    /** A visual's bell while one of its alerts fires: what its mark says. */
    alertsFiring: (p: { n: number; count: string }) => string;
    /** The popover's way to set another alert on the visual. */
    newAlert: () => string;
    /** The name a new alert is offered — `Revenue by region alert`. */
    alertNameFor: (p: { name: string }) => string;
    /** An alert's name field. */
    alertName: () => string;
    /** Under it, while it is empty. */
    alertNameMissing: () => string;
    /** Under it, while another alert holds the name. */
    alertNameTaken: (p: { name: string }) => string;
    /** Under it, while an alert on another page holds the name — `Another alert on Every visual is named …` (#1963). */
    alertNameTakenOnPage: (p: { name: string; page: string }) => string;
    /** Scope hint inside the alert editor when checked without page filters (#1963). */
    alertScopeAll: () => string;
    /** Scope hint inside the alert editor when checked with saved filters (#1963). */
    alertScopeFilters: (p: { filters: string }) => string;
    /** Scope note in the firing banner when an unfiltered alert fires on a filtered page (#1963). */
    alertBannerScopeAll: () => string;
    /** Scope note in the firing banner when an alert's saved filters differ from the page's active filters (#1963). */
    alertBannerScopeOwn: () => string;
    /** Over the condition rows: what they decide. */
    alertCondition: () => string;
    /** Under the condition while it is unfinished. */
    alertUnfinished: () => string;
    /** The visual's rows that meet the condition now — the block's eyebrow. */
    alertNow: () => string;
    /** Runs Now again with the condition as it stands. */
    alertRun: () => string;
    /**
     * Under Now's table — `2 of 4 rows meet it now`: the verb follows how many meet it (`n`), the noun how many rows the
     * visual has (`total`); `count` and `of` are the two formatted.
     */
    alertNowCount: (p: { n: number; count: string; total: number; of: string }) => string;
    /** Now with no row meeting the condition — `None of its 4 rows meets it now`; `of` is `total` formatted. */
    alertNowNone: (p: { total: number; of: string }) => string;
    /** Now with a condition to finish first. */
    alertNowWaits: () => string;
    /** An alert's pause: whether it is left unchecked. */
    alertPaused: () => string;
    /** The popover's commit. */
    alertSave: () => string;
    /** The popover's delete, which confirms in the popover. */
    alertDelete: () => string;
    /** Its confirmation — `Delete Region over 100?`. */
    alertDeleteConfirm: (p: { name: string }) => string;
    /** Keeps the alert, putting the confirmation away. */
    alertKeep: () => string;
    /** A Save refused for a visual of more rows than an alert watches (ALR-6) — both counts are formatted. */
    alertTooMany: (p: { count: string; limit: string }) => string;
    /** A Save another write overtook — `Region over 100 changed since you opened it — last changed by ana`; `why` is the record's words. */
    alertConflict: (p: { name: string; why: string }) => string;
    /** An alert's Save, or its Delete, of which it can't be known whether it is in. */
    alertUnknown: () => string;
    /** A visual its alert cannot be set on: a well to fill, a field its source lacks. */
    alertCannot: () => string;
    /** Where an alert stands, as a list says it — `Firing since 14:00`, `Paused`, `Watching`, `Visual removed`. */
    alertStatus: (p: { status: "firing" | "paused" | "watching" | "removed" | "cleared"; at?: string | undefined }) => string;
    /** The bar's bell — its accessible name, and its list's head; and the Configure tab's Alerts field's label. */
    alertBell: () => string;
    /** Under the Configure tab's Alerts, while it lists them: what checks them, and that they are saved by themselves. */
    alertsHint: () => string;
    /** The bar's list with no alert firing. */
    alertNoneFiring: () => string;
    /** One firing alert's line in the bar's list: its page, and when it fired — `Overview · fired 14:00`. */
    alertWhere: (p: { page: string; at: string }) => string;
    /** The banner over a page opened for an alert — `Region over 100 fired at 14:00`. */
    alertBanner: (p: { name: string; at: string }) => string;
    /** Under it: what met the condition — `2 rows met it`. */
    alertBannerRows: (p: { n: number; count: string }) => string;
    /** A deck's metric (#1879): a value in short with its unit after it — `612k AUD`. */
    valueWithUnit: (p: { value: string; unit: string }) => string;
    /** A deck's statuses, edited: one of the theme's status colours, as its dot's tooltip names it. */
    statusColor: (p: { color: "success" | "warning" | "danger" | "info" | "neutral" }) => string;
    /** A status's colours — the dots' group's name, for the keyboard — `Colour of running`. */
    statusColors: (p: { value: string }) => string;
    /** Whether a status's tag pulses — its switch's label. */
    statusPulse: () => string;
    /** How many rows hold a status — `120 rows`; `count` is formatted. */
    statusRows: (p: { n: number; count: string }) => string;
    /** A deck with no field in its Status well: what colours its values. */
    statusesNeedField: () => string;
    /** Under the statuses: what the order is, and what a value with no colour draws. */
    statusesHint: () => string;
    /** What a folded heading holds set, after its label while it is closed — `· value, x` (#1960, #1961). */
    foldSaid: (p: { words: readonly string[] }) => string;
    /** A pill's settings, opened in place under it (#1961) — their group's name, `Revenue settings`. */
    pillSettings: (p: { name: string }) => string;
    /** A combo series' folding heading over its value's period, goal, better, format and label (#1961). */
    seriesGoalFormat: () => string;
    /** A colour a style sets, as its closed heading says it — `series 3`. */
    styleSwatch: (p: { index: number }) => string;
    /** A dash a style sets, as its closed heading says it — `dashed`. */
    styleDash: (p: { dash: "solid" | "dashed" | "dotted" }) => string;
    /** A curve a style sets, as its closed heading says it — `step before`. */
    styleCurve: (p: { curve: "smooth" | "straight" | "step_before" | "step_after" }) => string;
    /** An opacity a style sets, as its closed heading says it — `opacity 0.75`; `value` is formatted. */
    styleOpacity: (p: { value: string }) => string;
    /** A point size a style sets — `size 6`; `value` is formatted. */
    styleSize: (p: { value: string }) => string;
    /** A fill a style sets — `fill 0.3`; `value` is formatted. */
    styleFill: (p: { value: string }) => string;
    /** A value's own format, as its closed heading says it — `money`. */
    pillFormat: (p: { format: "number" | "percent" | "currency" }) => string;
    /** A value's own label, as its closed heading says it — `label Units`. */
    pillLabel: (p: { label: string }) => string;
    /** The Configure tab's section of a kind's options (#1961). */
    display: () => string;
    /** The Configure tab's section of what a click does and what the visual follows (#1961). */
    clicksAndLinks: () => string;
    /** What a click does, as the closed section says it where it is not the kind's own — `opens Region detail`. */
    clickSaid: (p: { click: "select" | "filter" | "open" | "none"; page: string }) => string;
    /** An option set to a choice, as the closed Display section says it — `legend hidden`; both mid-sentence. */
    optionSaid: (p: { option: string; choice: string }) => string;
    /** A yes or no option turned off, or an optional one cleared, as the closed Display section says it — `no total row`. */
    optionOff: (p: { option: string }) => string;
    /** How many alerts a visual has, as its closed section says it — `2 alerts`; `count` is formatted. */
    alertsSaid: (p: { n: number; count: string }) => string;
    /** A chart's Axes section's heading (#1960). */
    axes: () => string;
    /** An axis's group head in it — `Value axis`, `X axis`; a combo's two measure axes by their side — `Y axis (left)`, `Y axis (right)`. */
    axisName: (p: { axis: "value" | "x" | "left" | "right" | "y" }) => string;
    /** An axis as the closed heading names what is set, mid-sentence — `value`, `x`. */
    axisWord: (p: { axis: "value" | "x" | "left" | "right" | "y" }) => string;
    /** A measure axis's least value. */
    axisLeast: () => string;
    /** Its greatest value. */
    axisGreatest: () => string;
    /** Under each: what an empty one does. */
    axisFits: () => string;
    /** Whether it starts at zero. */
    axisZero: () => string;
    /** A choice of it, as its segment says it. */
    axisZeroName: (p: { zero: "auto" | "include" | "omit" }) => string;
    /**
     * Under it: what Auto does — on a measure axis or a scatter's x, columns and areas from zero and lines near it; on a
     * number x axis (`number`: a line's, an area's or a combo's x that groups by a number), from its least value.
     */
    axisZeroHelp: (p: { number: boolean }) => string;
    /** How many ticks it draws. */
    axisTicks: () => string;
    /**
     * Under it: how many it draws unless set — 3 on a measure axis, 4 on a scatter's x, and on a number x axis (a line's,
     * an area's or a combo's x that groups by a number) at most as many as fit on a clean step.
     */
    axisTicksHelp: (p: { axis: "measure" | "scatter" | "number" }) => string;
    /** A combo's right axis's scale: its own, or its left axis's. */
    axisScale: () => string;
    /** A scale, as its segment says it. */
    axisScaleName: (p: { shared: boolean }) => string;
    /** A time axis's start. */
    axisStart: () => string;
    /** Under it: what an empty one does. */
    axisStartHelp: () => string;
    /** A time axis's end. */
    axisEnd: () => string;
    /** Under it: what an empty one does. */
    axisEndHelp: () => string;
    /** A least not under its greatest, refused. */
    axisBoundsRefused: () => string;
    /** A start not before its end, refused. */
    axisSpanRefused: () => string;
}

const StudioMessagesContext = createContext<StudioMessages>(studioMessages);

/**
 * The message table in effect — {@link studioMessages} with every
 * {@link StudioMessagesProvider} above overriding it.
 *
 * @returns The table
 */
export function useStudioMessages(): StudioMessages {
    return useContext(StudioMessagesContext);
}

/** Props of {@link StudioMessagesProvider}. */
export interface StudioMessagesProviderProps {
    /** The messages to override — any subset; the rest come from the table above. */
    messages: Partial<StudioMessages>;
    /** The subtree the overrides apply to. */
    children?: ReactNode;
}

/**
 * Override the Studio's words for a subtree — a translation, or a house style.
 * Providers nest: each overrides the table the one above it resolved.
 *
 * @remarks
 * The overrides are read by identity: define them once (module scope, or a
 * memo), as below.
 *
 * @param props - The overrides and the subtree
 * @returns The provider
 *
 * @example
 * ```tsx
 * const GERMAN: Partial<StudioMessages> = {
 *     nothingSelected: () => "Nichts ausgewählt",
 *     width: () => "Breite",
 * };
 *
 * <I18nProvider locale="de-DE">
 *     <StudioMessagesProvider messages={GERMAN}>
 *         <EastChakraComponent value={builder} />
 *     </StudioMessagesProvider>
 * </I18nProvider>
 * ```
 */
export function StudioMessagesProvider({ messages, children }: StudioMessagesProviderProps) {
    const parent = useStudioMessages();
    const value = useMemo(() => ({ ...parent, ...messages }), [parent, messages]);
    return createElement(StudioMessagesContext.Provider, { value }, children);
}
