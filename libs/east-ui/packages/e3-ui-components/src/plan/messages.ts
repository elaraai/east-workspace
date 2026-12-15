/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Every word the Plan says itself (#820) — ONE typed message table. The
 * canvas's own chrome (the toolbar, the footer, the diagnostics, a failed
 * run's line, the narrow layout's tabs and cards), the words it gives a reader for what
 * it shows only by shape or colour, and what its live region announces all
 * come from here. What the AUTHOR wrote — a row's label,
 * a footer item, a series title — is data, and never passes through it.
 *
 * Each message is a function of named parameters, so a translation can put
 * them where its grammar wants them and choose its own plural forms. Numbers
 * and dates arrive already formatted for the canvas's locale (`words.ts`);
 * `n` is the raw count beside a formatted `count`, for plural rules.
 *
 * English is the default. A host overrides any subset for a subtree with
 * {@link PlanMessagesProvider}; the locale numbers and dates format in comes
 * from react-aria's `I18nProvider` above the app (the browser's otherwise).
 *
 * @packageDocumentation
 */

import { createContext, createElement, useContext, useMemo, type ReactNode } from "react";
import type { ValueTypeOf } from "@elaraai/east";
import type { PlanPayloadType } from "@elaraai/e3-ui/internal";
import { editingMessages, getSomeorUndefined, type EditingMessages } from "@elaraai/east-ui-components";
import { withArticle } from "../shared/article.js";
import { pagedLoadingMessages, type PagedLoadingMessages } from "../shared/loading.js";
import type { ScheduleKeyRefusal } from "../shared/schedule/editing.js";
import { eventsNotCounted, hiddenByText, joinedWords as joined, keyRefusedText, kindPlural as pluralName, lowerWord, type HiddenWords } from "../shared/schedule/words.js";
import { timeMessages, type TimeMessages } from "../shared/time/scale.js";
import type { PlanTool } from "./links/connect.js";
import type { PlanFocusRole } from "./body-items.js";

/** A lifecycle state as the words name it — `EventStateType`, with the
 *  proposal arms spelled out. */
export type PlanStateWord =
    "estimated" | "added" | "recommended" | "removed" | "confirmed" | "in-progress" | "actual" | "rejected";

/** The grains, as a message receives them. */
export type PlanGrainWord = "group" | "resource";

/** An axis kind, as a message receives it (#631). */
export type PlanAxisWord = "time" | "number" | "ordinal";

/** A part of the canvas that can fail to render on its own (#811). A row is
 *  named to a reader by its label, and in `data-plan-error` by its key. */
export type PlanPart =
    | { kind: "row"; key: string; label: string }
    | { kind: "group"; label: string }
    | { kind: "expandRender" }
    | { kind: "expandGutter" }
    | { kind: "linksLayer" }
    | { kind: "popover" }
    | { kind: "hoverCard" };

/** The unit a horizon caption counts in — a time resolution, or a number axis's step. */
export type PlanHorizonUnit = "hour" | "day" | "week" | "month" | "quarter" | "year" | "step";

/** The period a horizon's bars count by (#1438): a day or a week too over the record's totals (#1732). */
export type PlanHorizonBucket = "day" | "week" | "month" | "quarter" | "year";

/** A chart layer kind, as the chart's summary names it. */
export type PlanChartLayerWord = "line" | "area" | "column" | "scatter" | "band";

/** An event mark's kind, as its name says it. */
export type PlanMarkWord = "milestone" | "decision" | "exception";

/** A tab of the library pane (#1195): the templates, the backlog, the series, or one of the author's own. */
export type PlanLibraryTabWord = "events" | "backlog" | "series" | "tab";

/** When a backlog event is due, as the Backlog tab groups it (PB28). */
export type PlanDueWord = "thisWeek" | "nextWeek" | "later" | "none";

/** A section of the inspector pane (#1197). */
export type PlanInspectorSection = "fields" | "bulk" | "window" | "measures";

/** A fact the inspector pane shows of an event or a row (#1197). */
export type PlanInspectorFact = "resource" | "start" | "end" | "at" | "lane" | "state" | "quantity" | "group" | "events" | "hours" | "quantities" | "from" | "to";

/**
 * What the inspector pane counts when nothing is selected (#1197, PB41): the
 * hours over the rows drawn (#1039), where a kind read by its cells counts
 * its events exactly and its hours over the rows on screen. The hours are those
 * of the kinds read — none where no kind's are, a kind past the cap named
 * among those not counted.
 */
export type PlanInspectorStat = "events" | "hours" | "hoursInView" | "backlog";

/**
 * The Plan's message table.
 *
 * @remarks
 * Parameters named `count`, `from`, `to`, `total`, `index` and `percent` are
 * numbers already formatted for the locale (a `percent` with its sign); `n`
 * is the raw number beside them, for plural rules. Dates (`date`, `at`,
 * `bucket`, `span`) are words the locale formatted.
 *
 * It carries the editing session's messages too ({@link EditingMessages},
 * #880: the history bar and the draft issues), so a host translates the
 * canvas's history bar where it translates the canvas; the time scale's
 * ({@link TimeMessages}, #1148: its ruler's week and quarter ticks and their
 * words), which the scale the Plan shares with the Calendar speaks; and the
 * footer's loading line over a paged source ({@link PagedLoadingMessages},
 * #1398: `lineLoading`, `lineFiltering`, `lineFailed`, `lineShort`), in what
 * the rail counts the rows in.
 */
export interface PlanMessages extends EditingMessages, TimeMessages, PagedLoadingMessages, HiddenWords {
    // ── The frame ──────────────────────────────────────────────────────────
    /** The treegrid's accessible name. */
    gridLabel: () => string;
    /** No window: a time or number axis that states none, with no bound slice
     *  range to supply one (#822 — the rows never do). */
    noWindow: () => string;
    /** No window: an ordinal axis with no values. */
    noWindowOrdinal: () => string;
    /** A part of the canvas, named — what its render-failure line says failed. */
    partName: (p: { part: PlanPart }) => string;
    /** A part's render-failure line. */
    partFailed: (p: { part: string; message: string }) => string;
    /** A row whose instants ride another arm than the axis (#811). */
    axisMismatch: (p: { found: PlanAxisWord; expected: PlanAxisWord }) => string;
    /** A row repeating the id of an earlier row on the canvas (#822) — `id` is
     *  the id's canonical text. */
    duplicateRow: (p: { id: string }) => string;
    /** The gutter's right rule, a separator a drag or a key moves (#1680's review): what a reader hears it as. */
    gutterHandle: () => string;

    // ── The toolbar ────────────────────────────────────────────────────────
    /** The grain segment's accessible name. */
    grainLabel: () => string;
    /** A grain's name — the grain segment and the ruler caption. */
    grainName: (p: { grain: PlanGrainWord }) => string;
    /** Expand every parent row, including nested groups. */
    expandAll: () => string;
    /** Collapse every parent row, including nested groups. */
    collapseAll: () => string;
    /** Where parents nest two or more levels deep: the button folding the deepest open level — its accessible name. */
    foldLevel: () => string;
    /** The button opening the next level — its accessible name. */
    openLevel: () => string;
    /** The chip naming the level the canvas is open down to, whose menu lists every level — its accessible name. */
    levelsLabel: () => string;
    /** A level no one series' title names, between the first and the last — `Level 2`: `count` its number, the top level's 1, formatted. */
    levelName: (p: { n: number; count: string }) => string;
    /** The first level — every parent folded — where no one series' title names the rows it shows. */
    levelsFolded: () => string;
    /** The last level — every parent open — where no one series' title names the rows it shows. */
    levelsOpen: () => string;
    /** The resolution segment's (and its one-chip menu's) accessible name. */
    resolutionLabel: () => string;
    /** A time resolution's name — its segment and its one-chip menu. */
    resolutionName: (p: { resolution: string }) => string;
    /** The key search's icon — what a toolbar short of room folds its box
     *  to — and the head of the popover it opens the box in (#1193). */
    keySearch: () => string;
    /** What the key search says where no record matches: it finds a record, and the rail narrows by its fields (#1513). */
    keySearchNoMatches: () => string;
    /** Why a pick could not go to its row, where the read threw no words of its own (#1513). */
    keySearchUnplaced: () => string;
    /** Why the choices hiding a row could not be cleared, where the clear threw no words of its own (#1513). */
    keySearchUncleared: () => string;
    /** The overlaps chip (#1198, PB52) — `3 overlaps`: the pairs of events
     *  that overlap in the window. */
    overlaps: (p: { n: number; count: string }) => string;
    /** The chip shortened to its count — `3` — what a toolbar short of room keeps of it. */
    overlapsShort: (p: { n: number; count: string }) => string;
    /** The chip's accessible name: its count, and what a click on it does. */
    overlapsLabel: (p: { n: number; count: string }) => string;

    // ── Diagnostics (#811) ─────────────────────────────────────────────────
    /** Rows drawn as diagnostic rows. */
    rowsSkipped: (p: { n: number; count: string }) => string;
    /** The same chip's accessible name, where it seeks to the first. */
    rowsSkippedSeek: (p: { n: number; count: string }) => string;
    /** A source that could not report its size. */
    sourceUnavailable: (p: { reason: string }) => string;
    /** A key search that failed. */
    searchFailed: (p: { reason: string }) => string;
    /** An axis the grid had to truncate. */
    truncated: (p: { n: number; count: string }) => string;

    // ── The footer's counts (#1193) ────────────────────────────────────────
    /** The event kinds' events in the window — `64 events`. */
    footerEvents: (p: { n: number; count: string }) => string;
    /**
     * The event kinds' events in the window when a kind's are not counted (#1039): its count is no number of them, the
     * days they run on — `13 events, print jobs not counted`; `count` `undefined` when no kind's are counted, `print
     * jobs not counted`. `kinds` are their names as running text writes them.
     */
    footerEventsNotCounted: (p: { n: number; count: string | undefined; kinds: readonly string[] }) => string;
    /** The event kinds' unscheduled events — `9 in backlog`. */
    footerBacklog: (p: { n: number; count: string }) => string;
    /** The changes waiting on Save — `4 pending`. */
    footerPending: (p: { n: number; count: string }) => string;
    /** When an event kind's record was last saved — `saved 14:02`: `when` is its time today, else its date and time. */
    footerSaved: (p: { when: string }) => string;
    /** What a source's Save notice counts (#1344) — the `rows` source's `row`, `rows`; an event kind's `print job event`: `kind` its name as running text writes it. */
    saveNoticeNoun: (p: { kind: string | undefined; n: number }) => string;
    /**
     * What the rail counts the `rows` source in where each of its entries is a group, the rows beneath it its members —
     * `groups`, or in the app's words `halls`: never the rows' own word, which there names the members a group holds.
     */
    groupsNoun: (p: { n: number }) => string;
    /**
     * What the footer's loading line names a failed read of the event kinds' rows by (#1398, CL3): the kinds whose own
     * events it could not read, as the rail counts them — `print job events`, `print job events and stop events`
     * (`kinds` each kind's noun) — else, none of theirs failing, the rows.
     */
    eventsFailedNoun: (p: { kinds: readonly string[] }) => string;

    // ── The narrowing (#1344) ──────────────────────────────────────────────
    /** A source of the slice whose narrowing could not be read: its banner's title — `Customers results unavailable`; `name` its label, or the noun the rail counts it in. */
    narrowingUnavailable: (p: { name: string }) => string;
    /** Its results moved while they were read. */
    narrowingChanged: (p: { name: string }) => string;
    /** Its results could not be read. */
    narrowingFailed: (p: { name: string }) => string;
    /** The window could not be written into a source of the slice: its banner's title — on a time axis, its dates. */
    windowUnavailable: (p: { axis: PlanAxisWord }) => string;
    /**
     * What an event source's count is within while a choice narrows the rows, said after its noun in place of its total
     * — `154,856 events in these dates`: the count is the window's, which a choice among the rows does not reach, and
     * `of` its total beside the rows' own count would read as reached.
     */
    countWithin: (p: { axis: PlanAxisWord }) => string;
    /** A library tab the rail leaves no card — `No templates match the filters`; `name` an author's tab's name as running text writes it. */
    libraryNarrowed: (p: { tab: PlanLibraryTabWord; name: string }) => string;
    /** The line under it. */
    libraryNarrowedHint: (p: { tab: PlanLibraryTabWord; name: string }) => string;

    // ── Too many to show (#1039, #1739, #1799) ─────────────────────────────
    /**
     * The one line over what the Plan can show at no period it offers — where a coarser one shows it, its columns take that
     * one themselves, and nothing is said: the event kinds with more events in view than it draws, and no totals to shade
     * them at any period (`kinds`, their names as running text writes them), and the rows' own collections the same
     * (`items`) — `Too many print jobs and items to show at once: pick a shorter range or narrow the filters.`
     */
    tooManyToShow: (p: { kinds: readonly string[]; items: boolean }) => string;

    // ── Too many links to draw (#1541, U10) ────────────────────────────────
    /** The notice's title: a link kind holding more links than are read — `10,001 flow links`; `kind` its name as running
     *  text writes it. */
    tooManyLinks: (p: { kind: string; n: number; count: string }) => string;
    /** The line under it. */
    tooManyLinksHint: () => string;
    /** The tools' strip's accessible name (#1541, U10). */
    toolsLabel: () => string;
    /** A tool's name — `Select`, `Connect`. */
    toolName: (p: { tool: PlanTool }) => string;
    /** A tool's hint: what a gesture does while it is held — `kind`, the link kind Connect draws, by its name. */
    toolHint: (p: { tool: PlanTool; kind: string }) => string;
    /** Connect's menu's accessible name: the link kind it draws. */
    connectDraws: () => string;
    /** What Connect's ghost says of the event it drags from: the link kind it draws, by its name — `Draw a feed`. */
    connectGhost: (p: { kind: string }) => string;
    /** What Connect's ghost says where its link may land: the kind and the two events it joins — `Feed · Catalogue covers → Catalogue`. */
    linkDrawn: (p: { kind: string; from: string; to: string }) => string;
    /** What a screen reader is told as Connect's drop draws its link — `Drew a feed from Catalogue covers to Catalogue.` (#1680's review). */
    linkDrawnSaid: (p: { kind: string; from: string; to: string }) => string;
    /**
     * Why Connect's draft doesn't land: its kind's end — `start` its `from`, `end` its `to` — holds no event of that
     * kind: `Feed can't end at Van 2`.
     */
    linkEndRefused: (p: { kind: string; end: "start" | "end"; item: string }) => string;
    /** Why Connect's draft doesn't land: the kind's record holds a link under the key this one's row builds. */
    linkHeld: (p: { kind: string }) => string;
    /** Why Connect's draft doesn't land: no key can be made for a new link of the kind, or its `rowKey` failed. */
    linkUnkeyed: (p: { kind: string }) => string;
    /** Why Connect's draft doesn't land: the kind's new row failed as it was made. */
    linkFailed: (p: { kind: string }) => string;
    /** The inspector's Connect to…, by the link kind it draws: its group's name — `Connect a flow`. */
    inspectorConnect: (p: { kind: string }) => string;
    /** A field of Connect to…: the link `kind` it draws, and the event it runs `to`. */
    inspectorConnectField: (p: { field: "kind" | "to" }) => string;

    // ── The library pane (#1195) ───────────────────────────────────────────
    /** The library pane's name. */
    libraryPane: () => string;
    /** A library tab — the author names their own tabs. */
    libraryTab: (p: { tab: Exclude<PlanLibraryTabWord, "tab"> }) => string;
    /** A library tab's empty state: its title — `No templates`, `Backlog clear`, `Nothing in Customers` (PB30); `name` is an author's tab's. */
    libraryEmpty: (p: { tab: PlanLibraryTabWord; name: string }) => string;
    /** The line under it. */
    libraryEmptyHint: (p: { tab: PlanLibraryTabWord; name: string }) => string;
    /** What a library tab's search box counts its cards as — `template`, `templates`. */
    libraryNoun: (p: { tab: PlanLibraryTabWord; n: number }) => string;
    /** What a library tab's cards are grouped by: its grouping control's words. */
    libraryGroupBy: (p: { tab: PlanLibraryTabWord }) => string;
    /** A template card's head: its kind's name, then the template's `group` (PB27) — `Print job · Jobs`. */
    templateGroup: (p: { kind: string; group: string | undefined }) => string;
    /** A template card's line — `Print job · 6 h · presses`: its kind's name, how long it runs (an instant kind's runs none), and the series it lands on. */
    templateLine: (p: { kind: string; duration: string | undefined; resources: readonly string[] }) => string;
    /** A link kind's template's second line (#1541, U10): its kind, and how it is used — `Flow · click to hold for Connect`. */
    linkTemplateLine: (p: { kind: string }) => string;
    /** A backlog card's line — `6 h · Press A · due Fri 16`: how long it takes, the resource it is on (`undefined`, on none), and when it is due. */
    backlogLine: (p: { duration: string; resource: string | undefined; due: string | undefined }) => string;
    /** When a backlog event is due — `due Fri 16`: `weekday` and `day` are its day's, formatted. */
    backlogDue: (p: { weekday: string; day: string }) => string;
    /** A backlog group, by when its events are due (PB28) — `Due this week`. */
    dueGroup: (p: { due: PlanDueWord }) => string;
    /** How long something takes — `6 h`, `2 h 15 m`, `45 m`: `hours` and `minutes` formatted, each `undefined` when it is none. */
    duration: (p: { hours: string | undefined; minutes: string | undefined }) => string;

    // ── The inspector pane (#1197) ─────────────────────────────────────────
    /** The inspector pane's name. */
    inspectorPane: () => string;
    /** Several events selected — `3 events`: the head of their list, and the collapsed pane's line. */
    inspectorEvents: (p: { n: number; count: string }) => string;
    /** How many of the events selected are of one kind — `Print job ×2`: `kind` is its name. */
    inspectorKindCount: (p: { kind: string; n: number; count: string }) => string;
    /** When an event runs — `Mon, Oct 5 · 06:00–14:00`; across days, `Mon, Oct 5, 22:00 – Tue, Oct 6, 06:00`
     *  (`endDay` its last day); an instant's, `Wed, Oct 7 · 12:00` (`to` undefined). Days and times are formatted. */
    inspectorWhen: (p: { day: string; from: string; endDay: string | undefined; to: string | undefined }) => string;
    /** An event with no time: in its kind's backlog. */
    inspectorUnscheduled: () => string;
    /** A section's head. */
    inspectorSection: (p: { section: PlanInspectorSection }) => string;
    /** A fact's label. */
    inspectorFact: (p: { fact: PlanInspectorFact }) => string;
    /** An event on no resource — and an event kind's row of them. */
    inspectorUnassigned: () => string;
    /** A row that is no resource's: the eyebrow over its name. */
    inspectorRow: () => string;
    /** One of the gestures on what is selected. */
    inspectorAction: (p: { action: "duplicate" | "delete" }) => string;
    /** Why Duplicate is off for a locked selection (#1815). */
    inspectorDuplicateLocked: () => string;
    /** Why Duplicate is off while edits cannot be recorded (#1815). */
    inspectorDuplicateBusy: () => string;
    /** A step of the bulk edit's shift in time — `−1 d`, `+1 h`. */
    inspectorShift: (p: { by: -1 | 1; unit: "day" | "hour" }) => string;
    /** A step of the bulk edit's shift on a number axis — `−1`, `+1`. */
    inspectorShiftStep: (p: { by: -1 | 1; step: string }) => string;
    /** The bulk edit's shift in time: its steps' group's name. */
    inspectorShiftLabel: () => string;
    /** A row's measures at the bucket a click on its plot named — `At Tue, Oct 20`: `bucket` in the axis's words. */
    inspectorAt: (p: { bucket: string }) => string;
    /** A row's measures before a click on its plot has named a bucket. */
    inspectorNoBucket: () => string;
    /** A measure with no value at the bucket. */
    inspectorNoValue: () => string;
    /** What a count says it counts when nothing is selected. */
    inspectorStat: (p: { stat: PlanInspectorStat; n: number }) => string;
    /**
     * What a row's facts, or the window's, leave out (#1039), as one line: the kinds they count none of, too many of
     * their events in view, none of them read — `Print jobs not counted: too many in view` — and the kinds whose events
     * they count but whose hours they do not, none of them read — `Print job hours not counted: too many in view`; both,
     * `Print jobs and Press check hours not counted: …`. `kinds` and `hours` are the kinds' names.
     */
    inspectorNotCounted: (p: { kinds: readonly string[]; hours: readonly string[] }) => string;
    /** A hint when nothing is selected — three of them. */
    inspectorHint: (p: { n: 1 | 2 | 3 }) => string;
    /** The hint in a phone's pane, nothing selected (ruled 3 Nov 2026): its cards take a tap, and it has no Esc or modifier keys. */
    inspectorHintTouch: () => string;
    /** One event's overlaps banner (#1198, PB53) — `Overlaps 2 events on Press B2`: `on` is its resource's name. */
    inspectorOverlaps: (p: { n: number; count: string; on: string }) => string;
    /** A row's overlaps banner (PB40) — `2 overlaps`: the pairs on the row's resource in the window. */
    inspectorRowOverlaps: (p: { n: number; count: string }) => string;
    /** One pair in a row's banner — `Market posters · Loyalty cards`: its events' titles. */
    inspectorOverlapPair: (p: { first: string; second: string }) => string;
    /** The banner over one event's form while the app's `ready` refuses it, which holds Save (#1525). */
    inspectorRefusals: () => string;
    /** The banner over one event its kind's `locked` holds where it is (#1541, U9): its form is read only, and it has no gestures. */
    inspectorLocked: () => string;
    /** The line under it. */
    inspectorLockedDetail: () => string;
    /** How many of several events selected are locked, which the bulk edit and Delete leave as they are — `2 locked: left as they are`. */
    inspectorLockedCount: (p: { n: number; count: string }) => string;
    /** The words of a selected link's × (#1541, U10) — `Remove flow`: its link kind's name. */
    linkRemove: (p: { name: string }) => string;
    /** A link kind's link, as the inspector names it — its head and its rail — by the two events it joins: `Event posters → Fold and trim`. */
    linkEnds: (p: { from: string; to: string }) => string;
    /** Several links selected — `3 links`. */
    inspectorLinks: (p: { n: number; count: string }) => string;

    // ── The horizon, the ruler, the axis in words ──────────────────────────
    /** The horizon strip's caption — `HORIZON · 26 WK`. */
    horizon: (p: { n: number; count: string; unit: PlanHorizonUnit }) => string;
    /** The horizon strip's meta line (#1438, #1818) — `max 1,559 events / mo`: its largest bucket's count, and the period its buckets are. */
    horizonMax: (p: { n: number; count: string; unit: PlanHorizonBucket }) => string;
    /** The horizon strip's meta line where nothing is in the horizon (#1438). */
    horizonNoData: () => string;
    /** A horizon bucket's count, after its period in its tooltip (#1438, #1818) — `1,284 events`. */
    horizonCount: (p: { n: number; count: string }) => string;
    /** The horizon brush's start handle, as a reader hears it (#1438). */
    horizonStart: () => string;
    /** The horizon brush's window, between its handles (#1438). */
    horizonWindow: () => string;
    /** The horizon brush's end handle (#1438). */
    horizonEnd: () => string;
    /** The ruler's now chip. */
    now: () => string;

    // ── Row focus (R1 / R2) ────────────────────────────────────────────────
    /** The focus band's way back. */
    allRows: () => string;
    /** The links focus caption — `Links · H1-P03 · 2 upstream · 1 linked · 3 downstream` (the band sets it in
     *  capitals); `label` is the focused row's gutter label, each count the rows its role gathers, formatted —
     *  `linked` `undefined` where no row is both upstream and downstream (#1680's review). */
    focusLinks: (p: { label: string; upstream: string | undefined; linked: string | undefined; downstream: string | undefined }) => string;
    /** The expand focus caption — `label` is the focused row's gutter label. */
    focusExpanded: (p: { label: string }) => string;
    /** A links focus's role band (#1680's review) — `Upstream`, `Focused`, `Linked`, `Downstream`. */
    focusRole: (p: { role: PlanFocusRole }) => string;
    /** What a role band with no rows says beside its name — `none`. */
    focusNone: () => string;
    /** A row a links focus gathers: its sub line — the rows it nests under, outermost first, then its own sub when it
     *  has one: `Contract A`, `Hall 1 / Press bay · 12k/h` (#1680's review). */
    focusPath: (p: { path: readonly string[]; sub: string | undefined }) => string;
    /** The links-focus control's accessible name. */
    linksControl: () => string;
    /** The expand control's accessible name. */
    expandControl: () => string;

    // ── Rows and bands ─────────────────────────────────────────────────────
    /** A group's derived member count — `8 rows`. While it covers only the
     *  loaded windows (a top-level section on a paged canvas still loading —
     *  the one parent whose members span windows, #822) it is a short bar,
     *  never a count (#1398, CL13). */
    groupMeta: (p: { n: number; count: string }) => string;
    /**
     * What a group's row says of a column it counts the events beneath it in (#1716), on its hover and to a reader —
     * `Oct 2026: 24 events — Print job 13, Paper delivery 5, Folding run 4, Trim 2`: `bucket` the column in words,
     * `count` its events, each record's share where it counts more than one, by its kinds' names (`shares`, their counts
     * formatted), and the kinds the viewer hides that it counts (`hidden`).
     */
    bandCount: (p: { bucket: string; n: number; count: string; shares: readonly { readonly names: string; readonly count: string }[]; hidden: readonly string[] }) => string;
    /**
     * What a group's row says of a record beneath it that it does not count (#1716), after a column's count — `Inspection
     * not counted: no totals kept by hall`: `names` its kinds' names; `why` its source lists no totals led by the `fields`
     * that name the row's group (`totals`), none at a period dividing the columns (`zoom`), or the filters choose what
     * they cannot answer (`filters`).
     */
    bandNotCounted: (p: { names: string; why: "totals" | "zoom" | "filters"; fields: readonly string[] }) => string;
    // A run of rows not drawn yet says nothing (#1398, CL3); a failed one says so once, in the footer line's words
    // (`lineFailed`, `retryRange`, `PagedLoadingMessages`).
    /** A failed window's retry button. */
    retry: () => string;
    /** A run bar's churn counter — `moved ×3`. */
    moved: (p: { n: number; count: string }) => string;
    /** A rollup band's caption — `×2 · 208 k sheets`. Always exact: a span parent
     *  rolls up one entry's subtree, which a window holds whole (#822). */
    rollupCaption: (p: { count: string | undefined; quantity: string | undefined }) => string;
    /** A quantity's caption — `96 k sheets` (#824): `value` is already formatted,
     *  through the quantity's own format; `unit` is the author's, when declared. */
    quantity: (p: { value: string; unit: string | undefined }) => string;
    /** Totals in several units, read together — a rollup band's `208 k sheets · 12 h`. */
    quantities: (p: { parts: readonly string[] }) => string;
    /** The resting chip of a proposed bucket tile. */
    planChip: () => string;
    /** A bucket cell's `+n` chip (#1267) — `+2`: the cell's tiles it has no room for. */
    tileMore: (p: { n: number; count: string }) => string;
    /** The chip's accessible name — `2 more events, Week of Jul 13, 2026, AM`: its cell's bucket and lane in words;
     *  `every` where it stands for every event the cell holds, none of them drawn — `1 event, …` (#1680's review). */
    tileMoreLabel: (p: { n: number; count: string; bucket: string; lane: string | undefined; every: boolean }) => string;

    // ── Moves (#825) ───────────────────────────────────────────────────────
    /** How a keyboard reader moves an element — the description of every one that moves. */
    moveHelp: () => string;
    /** An element picked up with the keyboard — `target` its row's name, `span` where it is, in words. */
    movePickedUp: (p: { item: string; target: string; span: string }) => string;
    /** Where a carried element would land now. */
    moveOver: (p: { item: string; target: string; span: string }) => string;
    /** Where the canvas's `canDrop` refuses a carried element — and why, when the event kinds' drag says (#1196). */
    moveRefused: (p: { item: string; target: string; span: string; reason?: string | undefined }) => string;
    /** A carried element dropped. */
    moveDropped: (p: { item: string; target: string; span: string }) => string;
    /** A carried element whose move could not be written — nothing changed. */
    moveFailed: (p: { item: string }) => string;
    /** A carry cancelled — the element stays where it was. */
    moveCancelled: (p: { item: string }) => string;

    // ── The event kinds' drag and drop (#1196) ─────────────────────────────
    /**
     * What the ghost says a drop does — `Brochure run · Press A1 · Mon, Oct 12,
     * 2026`: what lands (a template's name, an event's title, or `3 events`),
     * where (a resource's name, or `Unassigned`), and the day it starts, its
     * time after it when it has one (`· 06:00`).
     */
    dropCaption: (p: { what: string; where: string; day: string; time: string | undefined }) => string;
    /** Why an event can't land on a row: its kind lands on other series — `Needs presses`, their names lowercased; none, on no resource. */
    dropNeeds: (p: { resources: readonly string[] }) => string;
    /** The resource matches, but this sub-row displays a different event kind. */
    dropNeedsRow: (p: { kind: string }) => string;
    /** Why an event can't change now: its kind's record is not read yet, or a Save of it is under way — `kind` its name. */
    dropBusy: (p: { kind: string }) => string;
    /** Why a drop the kind's own write refuses can't land. */
    dropRefused: () => string;
    /** Why a drop that would change an event its kind's `locked` holds where it is can't land (#1541, U9) — `Spring catalogue is locked`. */
    dropLocked: (p: { event: string }) => string;
    /**
     * Why an event or a link is not added, or not changed, for its key (east-workspace#1709): the key its fields build,
     * or its kind's rule gave, is another's — `Another print job is keyed "J-2002" already`; the links naming it cannot
     * follow it under another; or none could be made. `kind` its kind's name, `why` as the editing says it.
     */
    keyRefused: (p: { kind: string; why: ScheduleKeyRefusal["why"] }) => string;
    /** An author's card over an event of its patch's kind — `Harbour Arts Society → Spring catalogue`. */
    dropCardOnEvent: (p: { card: string; event: string }) => string;
    /** An author's card anywhere but an event — `Drop a customer onto an event`: `fields` the fields its patch sets. */
    dropCardNeedsEvent: (p: { fields: readonly string[] }) => string;
    /** An author's card over an event of another kind — `Stops take no customer`: `kind` that kind's name, `fields` the fields the patch sets. */
    dropKindTakesNo: (p: { kind: string; fields: readonly string[] }) => string;
    /** An event over the Backlog tab, which unschedules it — `Spring catalogue → Backlog`. */
    dropUnschedule: (p: { what: string }) => string;
    /** An event over the Backlog tab whose kind has no backlog — its times are no Options: `Stops have no backlog`. */
    dropNoBacklog: (p: { kind: string }) => string;

    // ── The narrow layout (§10) ────────────────────────────────────────────
    /** The Groups tab. */
    tabGroups: () => string;
    /** The Rows tab. */
    tabRows: () => string;
    /** The Measures tab. */
    tabMeasures: () => string;
    /** A tab's count — "…" in its place over a partial prefix, until the source's read completes (#1398, CL13). */
    tabCount: (p: { n: number; count: string }) => string;
    /** A tab's count where a paged source's entries make no fixed number of what it lists — the Measures tab's, where
     *  some entries make more chart rows than others (#1398): `not counted`, as the Plan's event counts say theirs. */
    tabNotCounted: () => string;
    /** The card and section for rows in no group — and the band a links focus folds the rows it does not gather into
     *  (#1680's review). */
    otherRows: () => string;
    /** Back to the group list. */
    backToGroups: () => string;
    /** Back to every row. */
    backToAllRows: () => string;
    /** An empty row list. */
    noRows: () => string;
    /** More groups to show — `3 more groups · 24 rows`. */
    moreGroups: (p: { n: number; count: string; members: string | undefined }) => string;
    /** More rows to show. */
    moreRows: (p: { n: number; count: string }) => string;
    /** More measures to show. */
    moreMeasures: (p: { n: number; count: string }) => string;

    // ── Words for what the canvas shows by look (#819) ─────────────────────
    /** A lifecycle state. */
    state: (p: { state: PlanStateWord }) => string;
    /** A status tone — `warning`. */
    tone: (p: { tone: string }) => string;
    /** A status dot's accessible name — `Status: warning`. */
    status: (p: { tone: string }) => string;
    /** A span in words — `Jun 29, 2026 – Jul 27, 2026`. */
    span: (p: { from: string; to: string }) => string;
    /** A run bar's churn, in words. */
    movedTimes: (p: { n: number; count: string }) => string;
    /** What an element's name says of one held where it is (#1541, U9), which its lock says by look — `locked`. */
    lockedWord: () => string;
    /** What hovering a locked element says (#1815): why it does not move. */
    lockedTip: () => string;
    /** A run bar's accessible name; `status` its status's own words (#1541), which its ring says by colour; `locked` the lock's word, on a locked one. */
    runName: (p: { label: string; span: string; state: string; quantity: string | undefined; moved: string | undefined; status: string | undefined; locked: string | undefined }) => string;
    /** A run bar's hover tooltip (#1818) — its title, its machine/resource, and when it runs: `Brochure run · Press 100 · Nov 2, 2026 · 06:15–14:30`. */
    runTooltip: (p: { label: string; where: string; when: string }) => string;
    /** A span row's decision diamond's accessible name. */
    decisionName: (p: { at: string; applied: boolean }) => string;
    /** A bucket tile's accessible name; `status` its status's own words (#1541). */
    tileName: (p: { label: string | undefined; bucket: string; lane: string | undefined; state: string; status: string | undefined; locked: string | undefined }) => string;
    /** A cards chip's accessible name; `status` its status's own words (#1541). */
    chipName: (p: { label: string; span: string; state: string; status: string | undefined; locked: string | undefined }) => string;
    /** An event mark's accessible name; `status` its status's own words (#1541). */
    markName: (p: { label: string | undefined; kind: PlanMarkWord; applied: boolean; at: string; status: string | undefined; locked: string | undefined }) => string;
    /** A heat cell's value — `91, at or above the warning threshold`. */
    heatValue: (p: { value: string; warn: boolean }) => string;
    /** A cell or bucket with no value. */
    noData: () => string;
    /** A weight bar's value — `60% booked, planned`. */
    weightValue: (p: { percent: string; planned: boolean }) => string;
    /** One segment of a composition — `booked 60%`: its fill tag, and its
     *  share (the author's in-bar label, else the share as a percent). */
    segmentPart: (p: { fill: string; share: string }) => string;
    /** Accessible name of the docked `Plan.barCells` category legend when no `legendTitle` is declared (#1983). */
    barLegendLabel: () => string;
    /** One category stage inside a stacked bar cell — `Preventive 40` (#1983). */
    barPart: (p: { label: string; value: string }) => string;
    /** A stacked bar cell's breakdown — total, optional capacity & share, per-stage values, and warn/over status (#1983). */
    barValue: (p: {
        parts: readonly string[];
        total: string;
        capacity: string | undefined;
        percent: string | undefined;
        warn: boolean;
        over: boolean;
    }) => string;
    /** Parts read out together — a composition's segments, a table cell's
     *  parts: `booked 60%, slack 25%`. */
    list: (p: { parts: readonly string[] }) => string;
    /** A table part with no value (the muted em-dash). */
    noValue: () => string;
    /** A range of two values — a band's `lo–hi`. */
    valueRange: (p: { from: string; to: string }) => string;
    /** A bucket-quantised element's accessible name — `Week of Jun 29, 2026: 72`. */
    cellName: (p: { bucket: string; value: string }) => string;
    /** A table cell's input's accessible name — `Week of Jun 29, 2026: type a number` (#1438). */
    typedName: (p: { bucket: string }) => string;
    /** The history's step for a number typed into a table cell — `Set Orders, Week of Jun 29, 2026 to 15` (#1438). */
    typedStep: (p: { row: string; bucket: string; value: string }) => string;
    /** The history's step for a table cell cleared — `Clear Orders, Week of Jun 29, 2026` (#1438). */
    clearedStep: (p: { row: string; bucket: string }) => string;
    /** A table cell's typed text that reads as no number (#1438). */
    typedNotNumber: () => string;
    /** A fraction typed into a table cell whose values are whole numbers (#1438). */
    typedNotWhole: () => string;
    /** What a table cell folding several values of a position that takes typing says: the resolution they are at, and the
     *  Plan's zoom showing them apart — `Holds several values, one each week: zoom to week to type one` — or that it has
     *  none (#1438). */
    typedFolded: (p: { resolution: string | undefined; zoom: string | undefined }) => string;
    /** What a table cell of a position taking typing says at a zoom coarser than the Plan's finest, where it is a summary
     *  and takes none — `Zoom to week to edit`; a double click on it does (#1438). */
    typedZoomTo: (p: { zoom: string }) => string;
    /** A tone-strip block's value — `101, beyond threshold`. */
    toneValue: (p: { value: string; warn: boolean }) => string;
    /** A chart layer's name in the chart's summary — `line`, or `columns 2`
     *  when the chart has more than one of its kind. */
    chartLayer: (p: { kind: PlanChartLayerWord; index: string | undefined }) => string;
    /** A chart layer's values. */
    chartLayerValues: (p: { layer: string; min: string; max: string; last: string; n: number; breaches: string }) => string;
    /** A chart layer with no value in the window. */
    chartLayerEmpty: (p: { layer: string }) => string;
    /** A chart row's accessible name. */
    chartSummary: (p: { parts: readonly string[] }) => string;
    /** A chart row with no data layers. */
    chartNoData: () => string;
    /** A named series of a chart row, on its legend's line (#1750) — `Output k sheets`: `unit` its axis's label, where
     *  the axis names one. */
    chartSeries: (p: { name: string; unit: string | undefined }) => string;
    /** The value axis a series scales against, on its legend's line where its chart draws on both (#1750) — `left`. */
    chartAxisSide: (p: { side: "left" | "right" }) => string;
    /** A chart row's legend's last line, where the row has no room for every series (#1750) — `+2 more`; `every` where it
     *  has room for this line alone, which then stands for every series — `3 series`. */
    chartLegendMore: (p: { n: number; count: string; every: boolean }) => string;
    /** What a series of a chart row reads at a bucket, in its readout (#1753) — `42 (38–46) k sheets`: `value` its
     *  value there, `range` its band's ({@link PlanMessages.valueRange}), each formatted and `undefined` where it has
     *  none; `unit` its axis's label, where the axis names one. */
    chartReading: (p: { value: string | undefined; range: string | undefined; unit: string | undefined }) => string;

    // ── The live region (#819) ─────────────────────────────────────────────
    /** A row was selected. */
    announceSelected: (p: { label: string }) => string;
    /** The events selected on the canvas changed (#1197) — `3 events selected`; `n` 0 when the last left. */
    announceEvents: (p: { n: number; count: string }) => string;
    /** A section closed. */
    announceCollapsed: (p: { label: string }) => string;
    /** A section opened. */
    announceExpanded: (p: { label: string }) => string;
    /** A chart row changed height. */
    announceChart: (p: { label: string; expanded: boolean }) => string;
    /** A links focus opened. */
    announceLinked: (p: { label: string }) => string;
    /** An expand focus opened. */
    announceOpened: (p: { label: string }) => string;
    /** A row focus closed. */
    announceAllRows: () => string;
    /** The selection was cleared. */
    announceCleared: () => string;
    /** The grain changed. */
    announceGrain: (p: { grain: PlanGrainWord }) => string;
    /** The resolution changed. */
    announceResolution: (p: { resolution: string }) => string;
}

const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);

const HORIZON_UNIT: Record<PlanHorizonUnit, string> = {
    hour: "HR", day: "D", week: "WK", month: "MO", quarter: "Q", year: "YR", step: "STEPS",
};

const HORIZON_PER: Record<PlanHorizonBucket, string> = { day: "day", week: "wk", month: "mo", quarter: "q", year: "yr" };

const STATE_WORD: Record<PlanStateWord, string> = {
    estimated: "estimated",
    added: "proposed",
    recommended: "recommended",
    removed: "proposed removal",
    confirmed: "confirmed",
    "in-progress": "in progress",
    actual: "actual",
    rejected: "rejected",
};

/** A segment fill as the category its colour encodes. */
const FILL_WORD: Record<string, string> = {
    brand: "booked",
    success: "positive",
    warning: "caution",
    danger: "at risk",
    info: "info",
    neutral: "neutral",
    slack: "slack",
    free: "free",
};

const LAYER_WORD: Record<PlanChartLayerWord, string> = {
    line: "line", area: "area", column: "columns", scatter: "points", band: "range",
};

/** A links focus's role band (#1680's review). */
const FOCUS_ROLE: Record<PlanFocusRole, string> = {
    upstream: "Upstream", focused: "Focused", linked: "Linked", downstream: "Downstream",
};

/** The parts of a list that are there, comma-joined. */
const listed = (parts: ReadonlyArray<string | undefined>): string =>
    parts.filter((p): p is string => p !== undefined && p !== "").join(", ");

/** The fields a card's patch sets, as a noun — `customer`, `customer and stock` (an underscore a space); a patch that sets none, `card`. */
const fieldNoun = (fields: readonly string[]): string =>
    fields.length === 0 ? "card" : joined(fields.map((f) => f.replace(/_/g, " ")), "and");

/** What a library tab the rail narrows lists, as its narrowed words say it — `templates`, `backlog events`, an author's tab's name. */
const narrowedNoun = (tab: PlanLibraryTabWord, name: string): string =>
    (tab === "events" ? "templates" : tab === "backlog" ? "backlog events" : tab === "series" ? "series" : name);

/**
 * The Plan's English messages — the default table.
 */
export const planMessages: PlanMessages = {
    ...editingMessages,
    ...timeMessages,
    ...pagedLoadingMessages,
    gridLabel: () => "Plan",
    noWindow: () => "NO WINDOW — declare an axis window, or bind a slice whose range supplies it",
    noWindowOrdinal: () => "NO WINDOW — an ordinal axis needs at least one declared value",
    partName: ({ part }) => {
        switch (part.kind) {
            case "row": return `row ${part.label}`;
            case "group": return `group ${part.label}`;
            case "expandRender": return "expand render";
            case "expandGutter": return "expand gutter";
            case "linksLayer": return "links layer";
            case "popover": return "popover";
            case "hoverCard": return "hover card";
        }
    },
    partFailed: ({ part, message }) => `${part} could not render — ${message}`,
    axisMismatch: ({ found, expected }) => `AXIS MISMATCH — this row carries ${found} instants; the axis is ${expected}`,
    duplicateRow: ({ id }) => `DUPLICATE ID — an earlier row already has ${id}`,
    gutterHandle: () => "Width of the row names",

    grainLabel: () => "Grain",
    grainName: ({ grain }) => grain.toUpperCase(),
    expandAll: () => "Expand all",
    collapseAll: () => "Collapse all",
    foldLevel: () => "Fold a level",
    openLevel: () => "Open a level",
    levelsLabel: () => "Levels",
    levelName: ({ count }) => `Level ${count}`,
    levelsFolded: () => "All folded",
    levelsOpen: () => "All open",
    resolutionLabel: () => "Resolution",
    resolutionName: ({ resolution }) => resolution.toUpperCase(),
    keySearch: () => "Search Records",
    keySearchNoMatches: () => "No record matches. The filters narrow by a record's other fields.",
    keySearchUnplaced: () => "The record could not be found among the rows",
    keySearchUncleared: () => "The filters hiding the record could not be cleared",
    hiddenByFilters: () => "hidden by the filters",
    hiddenBy: ({ filters, also }) => hiddenByText(filters, also),
    overlaps: ({ n, count }) => `${count} ${plural(n, "overlap", "overlaps")}`,
    overlapsShort: ({ count }) => count,
    overlapsLabel: ({ n, count }) => `${count} ${plural(n, "overlap", "overlaps")} — select the first pair`,

    rowsSkipped: ({ n, count }) => `${count} ${plural(n, "row", "rows")} skipped`,
    rowsSkippedSeek: ({ n, count }) => `${count} ${plural(n, "row", "rows")} skipped — show the first`,
    sourceUnavailable: ({ reason }) => `source unavailable — ${reason}`,
    searchFailed: ({ reason }) => `search failed — ${reason}`,
    truncated: ({ count }) => `showing the first ${count} buckets — zoom in`,

    footerEvents: ({ n, count }) => `${count} ${plural(n, "event", "events")}`,
    footerEventsNotCounted: ({ n, count, kinds }) => eventsNotCounted({ n, count, kinds }),
    footerBacklog: ({ count }) => `${count} in backlog`,
    footerPending: ({ count }) => `${count} pending`,
    footerSaved: ({ when }) => `saved ${when}`,
    saveNoticeNoun: ({ kind, n }) => (kind === undefined ? plural(n, "row", "rows") : `${kind} ${plural(n, "event", "events")}`),
    groupsNoun: ({ n }) => plural(n, "group", "groups"),
    eventsFailedNoun: ({ kinds }) => (kinds.length === 0 ? "rows" : joined(kinds, "and")),

    narrowingUnavailable: ({ name }) => `${name.charAt(0).toUpperCase()}${name.slice(1)} results unavailable`,
    narrowingChanged: ({ name }) => `${name.charAt(0).toUpperCase()}${name.slice(1)} results changed; retry the narrowing.`,
    narrowingFailed: ({ name }) => `Could not load ${name} results`,
    windowUnavailable: ({ axis }) => (axis === "time" ? "Dates unavailable" : "Window unavailable"),
    countWithin: ({ axis }) => (axis === "time" ? "in these dates" : "in this range"),
    libraryNarrowed: ({ tab, name }) => `No ${narrowedNoun(tab, name)} match the filters`,
    libraryNarrowedHint: ({ tab, name }) => `Change or clear the filters to see more ${narrowedNoun(tab, name)}.`,

    tooManyToShow: ({ kinds, items }) =>
        `Too many ${joined([...kinds.map(pluralName), ...(items ? ["items"] : [])], "and")} to show at once: pick a shorter range or narrow the filters.`,
    tooManyLinks: ({ kind, n, count }) => `${count} ${kind} ${plural(n, "link", "links")}`,
    tooManyLinksHint: () => "Too many to draw: none of them is shown.",
    toolsLabel: () => "Tools",
    toolName: ({ tool }) => (tool === "connect" ? "Connect" : "Select"),
    toolHint: ({ tool, kind }) => (tool === "connect"
        ? `Connect — drag from one event to another to draw ${withArticle(lowerWord(kind))}`
        : "Select — a tap selects, a drag moves an event"),
    connectDraws: () => "Connect draws",
    connectGhost: ({ kind }) => `Draw ${withArticle(lowerWord(kind))}`,
    linkDrawn: ({ kind, from, to }) => `${kind} · ${from} → ${to}`,
    linkDrawnSaid: ({ kind, from, to }) => `Drew ${withArticle(lowerWord(kind))} from ${from} to ${to}.`,
    linkEndRefused: ({ kind, end, item }) => `${kind} can't ${end} at ${item}`,
    linkHeld: ({ kind }) => `That ${lowerWord(kind)} is drawn already`,
    linkUnkeyed: ({ kind }) => `No key can be made for a new ${lowerWord(kind)}`,
    linkFailed: ({ kind }) => `A new ${lowerWord(kind)} can't be made here`,
    inspectorConnect: ({ kind }) => `Connect ${withArticle(lowerWord(kind))}`,
    inspectorConnectField: ({ field }) => (field === "kind" ? "Link" : "Connect to"),

    libraryPane: () => "Library",
    libraryTab: ({ tab }) => (tab === "events" ? "Events" : tab === "backlog" ? "Backlog" : "Series"),
    libraryEmpty: ({ tab, name }) => (tab === "events" ? "No templates" : tab === "backlog" ? "Backlog clear"
        : tab === "series" ? "No series" : `Nothing in ${name}`),
    libraryEmptyHint: ({ tab, name }) => (tab === "events" ? "No event kind declares a template to drag in."
        : tab === "backlog" ? "Every event is scheduled."
            : tab === "series" ? "This plan shows nothing to hide."
                : `${name} lists nothing yet.`),
    libraryNoun: ({ tab, n }) => (tab === "events" ? plural(n, "template", "templates")
        : tab === "backlog" ? plural(n, "event", "events")
            : tab === "series" ? plural(n, "series", "series") : plural(n, "card", "cards")),
    libraryGroupBy: ({ tab }) => (tab === "events" ? "Kind" : tab === "backlog" ? "Due" : "Group"),
    templateGroup: ({ kind, group }) => (group !== undefined && group !== "" ? `${kind} · ${group}` : kind),
    templateLine: ({ kind, duration, resources }) =>
        [kind, duration, resources.length > 0 ? resources.join("/") : undefined]
            .filter((p): p is string => p !== undefined && p !== "").join(" · "),
    linkTemplateLine: ({ kind }) => `${kind} · click to hold for Connect`,
    backlogLine: ({ duration, resource, due }) => [duration, resource ?? "Unassigned", due]
        .filter((p): p is string => p !== undefined && p !== "").join(" · "),
    backlogDue: ({ weekday, day }) => `due ${weekday} ${day}`,
    dueGroup: ({ due }) => (due === "thisWeek" ? "Due this week" : due === "nextWeek" ? "Due next week" : due === "later" ? "Later" : "No date"),
    duration: ({ hours, minutes }) => (hours === undefined ? `${minutes ?? "0"} m` : minutes === undefined ? `${hours} h` : `${hours} h ${minutes} m`),

    inspectorPane: () => "Inspector",
    inspectorEvents: ({ n, count }) => `${count} ${plural(n, "event", "events")}`,
    inspectorKindCount: ({ kind, count }) => `${kind} ×${count}`,
    inspectorWhen: ({ day, from, endDay, to }) => (to === undefined ? `${day} · ${from}`
        : endDay === undefined ? `${day} · ${from}–${to}` : `${day}, ${from} – ${endDay}, ${to}`),
    inspectorUnscheduled: () => "Not scheduled — in the backlog",
    inspectorSection: ({ section }) => ({
        fields: "Fields", bulk: "Edit all", window: "In the window", measures: "Measures",
    })[section],
    inspectorFact: ({ fact }) => ({
        resource: "Resource", start: "Start", end: "End", at: "At", lane: "Lane", state: "State", quantity: "Quantity",
        group: "Group", events: "Events", hours: "Hours", quantities: "Quantity", from: "From", to: "To",
    })[fact],
    inspectorUnassigned: () => "Unassigned",
    inspectorRow: () => "Row",
    inspectorAction: ({ action }) => (action === "duplicate" ? "Duplicate" : "Delete"),
    inspectorDuplicateLocked: () => "Locked: can't be duplicated",
    inspectorDuplicateBusy: () => "Can't duplicate right now",
    inspectorShift: ({ by, unit }) => `${by < 0 ? "−" : "+"}1 ${unit === "day" ? "d" : "h"}`,
    inspectorShiftStep: ({ by, step }) => `${by < 0 ? "−" : "+"}${step}`,
    inspectorShiftLabel: () => "Shift",
    inspectorAt: ({ bucket }) => `At ${bucket}`,
    inspectorNoBucket: () => "Click the row's plot to read its measures at that bucket.",
    inspectorNoValue: () => "—",
    inspectorStat: ({ stat, n }) => ({
        events: plural(n, "Event", "Events"), hours: "Hours", hoursInView: "Hours in view", backlog: "In backlog",
    })[stat],
    inspectorNotCounted: ({ kinds, hours }) =>
        `${joined([...kinds.map(pluralName), ...hours.map((kind) => `${kind} hours`)], "and")} not counted: too many in view`,
    inspectorHint: ({ n }) => (n === 1 ? "Click an event to see it here — Shift, ⌘ or Ctrl adds another."
        : n === 2 ? "Click a row's plot to see the row and its measures at that bucket."
            : "Esc clears what is selected."),
    inspectorHintTouch: () => "Tap a card to see its row and its measures here.",
    inspectorOverlaps: ({ n, count, on }) => `Overlaps ${count} ${plural(n, "event", "events")} on ${on}`,
    inspectorRowOverlaps: ({ n, count }) => `${count} ${plural(n, "overlap", "overlaps")}`,
    inspectorOverlapPair: ({ first, second }) => `${first} · ${second}`,
    inspectorRefusals: () => "Not saved yet",
    inspectorLocked: () => "Locked",
    inspectorLockedDetail: () => "It can't be moved, changed or deleted.",
    inspectorLockedCount: ({ count }) => `${count} locked: left as they are`,
    linkRemove: ({ name }) => `Remove ${name}`,
    linkEnds: ({ from, to }) => `${from} → ${to}`,
    inspectorLinks: ({ n, count }) => `${count} ${plural(n, "link", "links")}`,

    horizon: ({ count, unit }) => `HORIZON · ${count} ${HORIZON_UNIT[unit]}`,
    horizonMax: ({ n, count, unit }) => `max ${count} ${plural(n, "event", "events")} / ${HORIZON_PER[unit]}`,
    horizonNoData: () => "no data",
    horizonCount: ({ n, count }) => `${count} ${plural(n, "event", "events")}`,
    horizonStart: () => "Window start",
    horizonWindow: () => "Window",
    horizonEnd: () => "Window end",
    now: () => "NOW",

    allRows: () => "← All rows",
    focusLinks: ({ label, upstream, linked, downstream }) => [
        `Links · ${label}`,
        upstream !== undefined ? `${upstream} upstream` : undefined,
        linked !== undefined ? `${linked} linked` : undefined,
        downstream !== undefined ? `${downstream} downstream` : undefined,
    ].filter((p): p is string => p !== undefined).join(" · "),
    focusExpanded: ({ label }) => `EXPANDED · ${label}`,
    focusRole: ({ role }) => FOCUS_ROLE[role],
    focusNone: () => "none",
    focusPath: ({ path, sub }) => (sub !== undefined && sub !== "" ? `${path.join(" / ")} · ${sub}` : path.join(" / ")),
    linksControl: () => "Focus linked rows",
    expandControl: () => "Expand row",

    groupMeta: ({ n, count }) => `${count} ${plural(n, "row", "rows")}`,
    bandCount: ({ bucket, n, count, shares, hidden }) => {
        const by = shares.length > 1 ? ` — ${shares.map((share) => `${share.names} ${share.count}`).join(", ")}` : "";
        const also = hidden.length > 0 ? `, hidden ${joined(hidden.map(lowerWord), "and")} among them` : "";
        return `${bucket}: ${count} ${plural(n, "event", "events")}${by}${also}`;
    },
    bandNotCounted: ({ names, why, fields }) => `${names} not counted: ${why === "totals" ? `no totals kept by ${joined(fields, "and")}`
        : why === "zoom" ? "no totals at this zoom" : "the filters choose what its totals can't answer"}`,
    retry: () => "Retry",
    moved: ({ count }) => `moved ×${count}`,
    rollupCaption: ({ count, quantity }) =>
        [count !== undefined ? `×${count}` : undefined, quantity]
            .filter((p): p is string => p !== undefined && p !== "").join(" · "),
    quantity: ({ value, unit }) => (unit !== undefined && unit !== "" ? `${value} ${unit}` : value),
    quantities: ({ parts }) => parts.join(" · "),
    planChip: () => "plan",
    tileMore: ({ count }) => `+${count}`,
    tileMoreLabel: ({ n, count, bucket, lane, every }) =>
        listed([`${count} ${every ? "" : "more "}${plural(n, "event", "events")}`, bucket, lane]),

    moveHelp: () =>
        "Press Space to pick it up. The arrow keys then move it — Shift with left or right moves its end, Alt its start — " +
        "Space drops it, and Escape cancels.",
    movePickedUp: ({ item, target, span }) => `Picked up ${item}: ${target}, ${span}`,
    moveOver: ({ item, target, span }) => `${item}: ${target}, ${span}`,
    moveRefused: ({ item, target, span, reason }) => `${item} cannot be dropped on ${target}, ${span}${reason !== undefined && reason !== "" ? ` — ${reason}` : ""}`,
    moveDropped: ({ item, target, span }) => `Dropped ${item} on ${target}, ${span}`,
    moveFailed: ({ item }) => `${item} could not be moved`,
    moveCancelled: ({ item }) => `${item} was not moved`,

    dropCaption: ({ what, where, day, time }) => `${what} · ${where} · ${time === undefined ? day : `${day} · ${time}`}`,
    dropNeeds: ({ resources }) => (resources.length === 0 ? "Goes on no resource" : `Needs ${joined(resources, "or")}`),
    dropNeedsRow: ({ kind }) => `Drop on ${withArticle(kind)} row`,
    dropBusy: ({ kind }) => `${kind} can't change now`,
    dropRefused: () => "Can't go here",
    dropLocked: ({ event }) => `${event} is locked`,
    keyRefused: ({ kind, why }) => keyRefusedText(kind, why),
    dropCardOnEvent: ({ card, event }) => `${card} → ${event}`,
    dropCardNeedsEvent: ({ fields }) => `Drop ${withArticle(fieldNoun(fields))} onto an event`,
    dropKindTakesNo: ({ kind, fields }) => `${pluralName(kind)} take no ${fieldNoun(fields)}`,
    dropUnschedule: ({ what }) => `${what} → Backlog`,
    dropNoBacklog: ({ kind }) => `${pluralName(kind)} have no backlog`,

    tabGroups: () => "Groups",
    tabRows: () => "Rows",
    tabMeasures: () => "Measures",
    tabCount: ({ count }) => count,
    tabNotCounted: () => "not counted",
    otherRows: () => "Other rows",
    backToGroups: () => "← Groups",
    backToAllRows: () => "← All rows",
    noRows: () => "No rows",
    moreGroups: ({ n, count, members }) =>
        `${count} more ${plural(n, "group", "groups")}${members !== undefined ? ` · ${members}` : ""}`,
    moreRows: ({ n, count }) => `${count} more ${plural(n, "row", "rows")}`,
    moreMeasures: ({ n, count }) => `${count} more ${plural(n, "measure", "measures")}`,

    state: ({ state }) => STATE_WORD[state],
    tone: ({ tone }) => tone,
    status: ({ tone }) => `Status: ${tone}`,
    span: ({ from, to }) => `${from} – ${to}`,
    movedTimes: ({ n, count }) => `moved ${count} ${plural(n, "time", "times")}`,
    lockedWord: () => "locked",
    lockedTip: () => "Locked: can't be moved, changed or deleted",
    runName: ({ label, span, state, quantity, moved, status, locked }) => listed([label, span, state, quantity, moved, status, locked]),
    runTooltip: ({ label, where, when }) => [label, where, when].filter((p) => p !== "").join(" · "),
    decisionName: ({ at, applied }) => `Decision, ${at}, ${applied ? "applied" : "pending"}`,
    tileName: ({ label, bucket, lane, state, status, locked }) => listed([label ?? "Event", bucket, lane, state, status, locked]),
    chipName: ({ label, span, state, status, locked }) => listed([label, span, state, status, locked]),
    markName: ({ label, kind, applied, at, status, locked }) => {
        const what = kind === "decision" ? `decision, ${applied ? "applied" : "pending"}` : kind;
        return label !== undefined
            ? listed([label, what, at, status, locked])
            : listed([what.charAt(0).toUpperCase() + what.slice(1), at, status, locked]);
    },
    heatValue: ({ value, warn }) => (warn ? `${value}, at or above the warning threshold` : value),
    noData: () => "no data",
    weightValue: ({ percent, planned }) => `${percent} booked${planned ? ", planned" : ""}`,
    segmentPart: ({ fill, share }) => `${FILL_WORD[fill] ?? fill} ${share}`,
    barLegendLabel: () => "Category legend",
    barPart: ({ label, value }) => `${label} ${value}`,
    barValue: ({ parts, total, capacity, percent, warn, over }) => {
        const head = capacity !== undefined
            ? `${total} / ${capacity}${percent !== undefined ? ` (${percent})` : ""}`
            : total;
        const suffix = over ? ", exceeds capacity" : warn ? ", at or above the warning threshold" : "";
        return parts.length > 0 ? `${head} — ${parts.join(", ")}${suffix}` : `${head}${suffix}`;
    },
    list: ({ parts }) => parts.join(", "),
    noValue: () => "no value",
    valueRange: ({ from, to }) => `${from}–${to}`,
    cellName: ({ bucket, value }) => `${bucket}: ${value}`,
    typedName: ({ bucket }) => `${bucket}: type a number`,
    typedStep: ({ row, bucket, value }) => `Set ${row}, ${bucket} to ${value}`,
    clearedStep: ({ row, bucket }) => `Clear ${row}, ${bucket}`,
    typedNotNumber: () => "Type a number",
    typedNotWhole: () => "Type a whole number",
    typedFolded: ({ resolution, zoom }) => {
        const several = resolution === undefined ? "Holds several values" : `Holds several values, one each ${resolution}`;
        return zoom === undefined ? `${several}, and no zoom shows them apart` : `${several}: zoom to ${zoom} to type one`;
    },
    typedZoomTo: ({ zoom }) => `Zoom to ${zoom} to edit`,
    toneValue: ({ value, warn }) => (warn ? `${value}, beyond threshold` : value),
    chartLayer: ({ kind, index }) => (index !== undefined ? `${LAYER_WORD[kind]} ${index}` : LAYER_WORD[kind]),
    chartLayerValues: ({ layer, min, max, last, n, breaches }) =>
        `${layer} min ${min}, max ${max}, last ${last}${n > 0 ? `, ${breaches} beyond threshold` : ""}`,
    chartLayerEmpty: ({ layer }) => `${layer} no data in the window`,
    chartSummary: ({ parts }) => `Chart: ${parts.join("; ")}`,
    chartNoData: () => "Chart: no data",
    chartSeries: ({ name, unit }) => (unit !== undefined && unit !== "" ? `${name} ${unit}` : name),
    chartAxisSide: ({ side }) => side,
    chartLegendMore: ({ count, every }) => (every ? `${count} series` : `+${count} more`),
    chartReading: ({ value, range, unit }) => {
        const reading = value === undefined ? range ?? "" : range === undefined ? value : `${value} (${range})`;
        return unit !== undefined && unit !== "" ? `${reading} ${unit}` : reading;
    },

    announceSelected: ({ label }) => `Selected ${label}`,
    announceEvents: ({ n, count }) => (n === 0 ? "No event selected" : `${count} ${plural(n, "event", "events")} selected`),
    announceCollapsed: ({ label }) => `${label} collapsed`,
    announceExpanded: ({ label }) => `${label} expanded`,
    announceChart: ({ label, expanded }) => `${label} chart ${expanded ? "expanded" : "collapsed"}`,
    announceLinked: ({ label }) => `Showing rows linked to ${label}`,
    announceOpened: ({ label }) => `${label} opened in place`,
    announceAllRows: () => "Showing all rows",
    announceCleared: () => "Selection cleared",
    announceGrain: ({ grain }) => `Grain: ${grain}`,
    announceResolution: ({ resolution }) => `Resolution: ${resolution}`,
};

/** The app's words for what the Plan draws of its own, as the payload carries them (#1516). */
export type PlanVocabulary = ValueTypeOf<typeof PlanPayloadType>["vocabulary"];

/**
 * A table in the app's own words (#1516): each word the app gave over the table above it, wherever the table says it, and
 * the rest as they stood, so a host's translation stands where the app gave none.
 *
 * @param parent - The table above
 * @param v - The app's words
 * @returns The table
 */
export function planMessagesIn(parent: PlanMessages, v: PlanVocabulary): PlanMessages {
    const unassigned = getSomeorUndefined(v.unassigned);
    const events = getSomeorUndefined(v.events);
    const backlog = getSomeorUndefined(v.backlog);
    const series = getSomeorUndefined(v.series);
    const groups = getSomeorUndefined(v.groups);
    const rows = getSomeorUndefined(v.rows);
    const measures = getSomeorUndefined(v.measures);
    const inText = backlog === undefined ? undefined : lowerWord(backlog);
    const seriesText = series === undefined ? undefined : lowerWord(series);
    const rowsText = rows === undefined ? undefined : lowerWord(rows.other);
    const due: Readonly<Record<PlanDueWord, string | undefined>> = {
        thisWeek: getSomeorUndefined(v.dueThisWeek), nextWeek: getSomeorUndefined(v.dueNextWeek), later: getSomeorUndefined(v.later), none: getSomeorUndefined(v.noDate),
    };
    const states: Readonly<Record<PlanStateWord, string | undefined>> = {
        estimated: getSomeorUndefined(v.estimated), added: getSomeorUndefined(v.proposed), recommended: getSomeorUndefined(v.recommended),
        removed: getSomeorUndefined(v.removal), confirmed: getSomeorUndefined(v.confirmed), "in-progress": getSomeorUndefined(v.inProgress),
        actual: getSomeorUndefined(v.actual), rejected: getSomeorUndefined(v.rejected),
    };
    /** What a narrowed tab says lists, in the app's word, the table's own sentence around it. */
    const narrowedName = (tab: PlanLibraryTabWord, name: string): { tab: PlanLibraryTabWord; name: string } =>
        (tab === "backlog" && inText !== undefined ? { tab: "tab", name: `${inText} events` } : tab === "series" && seriesText !== undefined ? { tab: "tab", name: seriesText } : { tab, name });
    return {
        ...parent,
        inspectorUnassigned: () => unassigned ?? parent.inspectorUnassigned(),
        backlogLine: (p) => parent.backlogLine({ ...p, resource: p.resource ?? unassigned }),
        libraryTab: ({ tab }) => ({ events, backlog, series })[tab] ?? parent.libraryTab({ tab }),
        libraryEmpty: (p) => (p.tab === "backlog" && backlog !== undefined ? `${backlog} clear` : p.tab === "series" && seriesText !== undefined ? `No ${seriesText}` : parent.libraryEmpty(p)),
        libraryNoun: (p) => (p.tab === "series" && seriesText !== undefined ? seriesText : parent.libraryNoun(p)),
        libraryNarrowed: ({ tab, name }) => parent.libraryNarrowed(narrowedName(tab, name)),
        libraryNarrowedHint: ({ tab, name }) => parent.libraryNarrowedHint(narrowedName(tab, name)),
        inspectorUnscheduled: () => (inText === undefined ? parent.inspectorUnscheduled() : `Not scheduled — in the ${inText}`),
        footerBacklog: (p) => (inText === undefined ? parent.footerBacklog(p) : `${p.count} in ${inText}`),
        inspectorStat: (p) => (p.stat === "backlog" && inText !== undefined ? `In ${inText}` : parent.inspectorStat(p)),
        dropUnschedule: (p) => (backlog === undefined ? parent.dropUnschedule(p) : `${p.what} → ${backlog}`),
        dropNoBacklog: (p) => (inText === undefined ? parent.dropNoBacklog(p) : `${pluralName(p.kind)} have no ${inText}`),
        dueGroup: ({ due: at }) => due[at] ?? parent.dueGroup({ due: at }),
        state: ({ state }) => states[state] ?? parent.state({ state }),
        tabGroups: () => groups?.other ?? parent.tabGroups(),
        backToGroups: () => (groups === undefined ? parent.backToGroups() : `← ${groups.other}`),
        moreGroups: (p) => (groups === undefined ? parent.moreGroups(p)
            : `${p.count} more ${lowerWord(plural(p.n, groups.one, groups.other))}${p.members !== undefined ? ` · ${p.members}` : ""}`),
        // An event's resource is one of the rows: `Press`, as a group is a `Hall` (review of #1481, finding 5).
        inspectorFact: ({ fact }) => (fact === "group" && groups !== undefined ? groups.one
            : fact === "resource" && rows !== undefined ? rows.one : parent.inspectorFact({ fact })),
        tabRows: () => rows?.other ?? parent.tabRows(),
        allRows: () => (rowsText === undefined ? parent.allRows() : `← All ${rowsText}`),
        backToAllRows: () => (rowsText === undefined ? parent.backToAllRows() : `← All ${rowsText}`),
        noRows: () => (rowsText === undefined ? parent.noRows() : `No ${rowsText}`),
        otherRows: () => (rowsText === undefined ? parent.otherRows() : `Other ${rowsText}`),
        moreRows: (p) => (rows === undefined ? parent.moreRows(p) : `${p.count} more ${lowerWord(plural(p.n, rows.one, rows.other))}`),
        groupMeta: (p) => (rows === undefined ? parent.groupMeta(p) : `${p.count} ${lowerWord(plural(p.n, rows.one, rows.other))}`),
        inspectorRow: () => rows?.one ?? parent.inspectorRow(),
        saveNoticeNoun: (p) => (p.kind === undefined && rows !== undefined ? lowerWord(plural(p.n, rows.one, rows.other)) : parent.saveNoticeNoun(p)),
        groupsNoun: (p) => (groups === undefined ? parent.groupsNoun(p) : lowerWord(plural(p.n, groups.one, groups.other))),
        eventsFailedNoun: (p) => (p.kinds.length === 0 && rowsText !== undefined ? rowsText : parent.eventsFailedNoun(p)),
        announceAllRows: () => (rowsText === undefined ? parent.announceAllRows() : `Showing all ${rowsText}`),
        tabMeasures: () => measures?.other ?? parent.tabMeasures(),
        moreMeasures: (p) => (measures === undefined ? parent.moreMeasures(p) : `${p.count} more ${lowerWord(plural(p.n, measures.one, measures.other))}`),
        inspectorSection: ({ section }) => (section === "measures" && measures !== undefined ? measures.other : parent.inspectorSection({ section })),
    };
}

const PlanMessagesContext = createContext<PlanMessages>(planMessages);

/**
 * The message table in effect — {@link planMessages} with every
 * {@link PlanMessagesProvider} above overriding it.
 *
 * @returns The table
 */
export function usePlanMessages(): PlanMessages {
    return useContext(PlanMessagesContext);
}

/** Props of {@link PlanVocabularyProvider}. */
export interface PlanVocabularyProviderProps {
    /** The app's words, the same object while they hold. */
    vocabulary: PlanVocabulary;
    /** The subtree they apply to. */
    children?: ReactNode;
}

/**
 * The app's own words for a Plan (#1516), over whatever table a host gives it.
 *
 * @param props - The words and the subtree
 * @returns The provider
 */
export function PlanVocabularyProvider({ vocabulary, children }: PlanVocabularyProviderProps) {
    const parent = usePlanMessages();
    const value = useMemo(() => planMessagesIn(parent, vocabulary), [parent, vocabulary]);
    return createElement(PlanMessagesContext.Provider, { value }, children);
}

/** Props of {@link PlanMessagesProvider}. */
export interface PlanMessagesProviderProps {
    /** The messages to override — any subset; the rest come from the table above. */
    messages: Partial<PlanMessages>;
    /** The subtree the overrides apply to. */
    children?: ReactNode;
}

/**
 * Override the Plan's words for a subtree — a translation, or a house style.
 * Providers nest: each overrides the table the one above it resolved.
 *
 * @remarks
 * The overrides are read by identity: define them once (module scope, or a
 * memo), as below. A new object on every render hands every canvas beneath
 * a new table, and each re-derives all of its words.
 *
 * @param props - The overrides and the subtree
 * @returns The provider
 *
 * @example
 * ```tsx
 * const GERMAN: Partial<PlanMessages> = {
 *     allRows: () => "← Alle Zeilen",
 *     tabRows: () => "Zeilen",
 *     groupMeta: ({ count }) => `${count} Zeilen`,
 * };
 *
 * <I18nProvider locale="de-DE">
 *     <PlanMessagesProvider messages={GERMAN}>
 *         <EastChakraComponent value={plan} />
 *     </PlanMessagesProvider>
 * </I18nProvider>
 * ```
 */
export function PlanMessagesProvider({ messages, children }: PlanMessagesProviderProps) {
    const parent = usePlanMessages();
    const value = useMemo(() => ({ ...parent, ...messages }), [parent, messages]);
    return createElement(PlanMessagesContext.Provider, { value }, children);
}
