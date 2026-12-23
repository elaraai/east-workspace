/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Every word the Sheet says itself (#861) — ONE typed message table, the
 * Plan's #820 table's twin. The toolbar and the view tabs, the header, the
 * rows, a failed run's line, the strip, the editor and the link cells, the
 * footer and the history bar, the insertion chips, the message each gesture
 * leaves, and the words it gives a reader for what it shows only by look all
 * come from here. What the AUTHOR wrote — a column's header, a group's noun,
 * a register's labels, a lock's tag, a footer item — is data, and never
 * passes through it; neither does what an input GRAMMAR reads (the date and
 * link grammars keep their forms).
 *
 * Each message is a function of named parameters, so a translation can put
 * them where its grammar wants them and choose its own plural forms. Numbers
 * arrive already formatted for the sheet's locale (the shared formatters,
 * #850); `n` is the raw count beside a formatted `count`, for plural rules. A
 * row's number is its identifier and arrives as written.
 *
 * English is the default. A host overrides any subset for a subtree with
 * {@link SheetMessagesProvider}; the locale numbers format in comes from
 * react-aria's `I18nProvider` above the app (the browser's otherwise).
 *
 * @packageDocumentation
 */

import { createContext, createElement, useContext, useMemo, type ReactNode } from "react";
import { editingMessages, getSomeorUndefined, type EditingMessages } from "@elaraai/east-ui-components";
import { type EditHistoryWord } from "@elaraai/east-ui-components/internal";
import { withArticle } from "../shared/article.js";
import { pagedLoadingMessages, type PagedLoadingMessages } from "../shared/loading.js";
import { lockWords, type LockWords } from "../shared/lock.js";
import { hiddenByText } from "../shared/schedule/hidden.js";
import { pluralKind } from "./link/grammar.js";
import type { SheetControlNoun, SheetKind } from "./model.js";
import type { SheetValue } from "./frame/index.js";

/** A date column's level, as the words name it (#844). */
export type SheetLevelWord = "week" | "day" | "range" | "time";

/** Which half of a link cell. */
export type SheetHalfWord = "from" | "to";

/** Where an actual instant stands against the wanted date (#844). */
export type SheetToneWord = "on" | "late" | "early";

/** The history bar's states that say something — the shared editing session's (#879). */
export type SheetHistoryWord = EditHistoryWord;

/** What a view narrows by, as its hover title names it (B§8). */
export type SheetScopeWord = "query" | "range" | "filter" | "none";

/** How the arity half's named members stand against the implied count (B§4.6). */
export type SheetArityWord = "short" | "exact" | "over";

/** A tab of a builder's library pane: the templates, the columns, or one of the author's own (#1184, #1186). */
export type SheetLibraryTabWord = "rows" | "columns" | "tab";

/** A tab of a builder's inspector pane (#1184). */
export type SheetInspectorTabWord = "details" | "issues";

/** What the inspector shows one of (#1188): a row, a group's line, or a group's band. */
export type SheetInspectWord = "row" | "line" | "band";

/** A gesture of the inspector's (#1188). */
export type SheetInspectActionWord = "duplicate" | "delete" | "addLine" | "editInSheet" | "clear";

/**
 * Where a drop lands (#1187), as the words name it: before or after a row, a
 * line or a group (`what`, worded as the inspector names it); at a group's
 * start or its end; at the sheet's end; or, on a keyed source, where its key
 * sorts — a new row, or a new group (`noun`, the host's word for one).
 */
export type SheetDropPlaceWord =
    | { place: "before" | "after"; what: string }
    | { place: "start" | "end"; what: string }
    | { place: "sheetEnd" }
    | { place: "sorted"; group: boolean; noun: string };

/**
 * Why a drop is refused where it rests (#1187): the sheet takes no edit; no
 * row (`line`: a grouped sheet's line) or group may be added; a card lands
 * only on a row or only on a band; a cell it sets is read only there; the row
 * it carries or lands on, or its group, is locked (`words`, the lock's own); the
 * rows or the groups keep their place, or their key order; a line moves only
 * within its group (`what`, the group) and never out of the groups. `noun` and
 * `nouns` are the host's words for a group.
 */
export type SheetDropRefusalWord =
    | { why: "readOnly" | "ontoBand" }
    | { why: "insertGroup" | "noGroupMove"; nouns: string }
    | { why: "insert" | "ontoRow" | "noMove"; line: boolean }
    | { why: "keyOrder"; group: boolean; nouns: string }
    | { why: "column"; header: string }
    | { why: "locked"; words: string }
    | { why: "within"; what: string }
    | { why: "lineOut"; noun: string };

/**
 * Why a paste, a clear or an edit left a cell as it was: a mark locks it
 * (`words`, the lock's own); its column is read only; its value isn't an
 * option, so it is never empty; it is an action cell, which only its actions
 * change; it is edited where ⏎ opens it, never in the grid (#1531); it steps
 * in place on a row the upstream system owns, which takes no step there (T9);
 * `text` is no value its column reads, and a column from data keeps none it
 * can't read; its column's options rule does not offer its row the member a
 * fill would copy into it (`member`, as its cell shows it,
 * east-workspace#1915); or it stands for columns folded away, which no
 * gesture reaches while they are (east-workspace#1844). `header` is the
 * cell's column's — a stand-in's, its fold's.
 */
export type SheetCellRefusalWord =
    | { why: "locked"; words: string }
    | { why: "readOnly" | "noClear" | "action" | "opens" | "owned" | "folded"; header: string }
    | { why: "unread"; header: string; text: string }
    | { why: "notOffered"; header: string; member: string };

/**
 * How many cells holding a control of one kind a gesture passed by (east-workspace#1915): the noun its count is said in
 * — `action`, `button` — how many, and that count formatted for the locale.
 */
export interface SheetControlCountWord {
    /** The noun. */
    noun: SheetControlNoun;
    /** How many, raw: for the plural. */
    n: number;
    /** How many, formatted. */
    count: string;
}

/**
 * Why a row may not take an action now, as the strip says it of the ring's row (R3) and a host of the rows it acts on
 * by their ids (east-workspace#1915): it takes no edit — the sheet is read only, a mark locks its action cell, or the
 * upstream system owns it (`readOnly`); nothing of it is read (`unread`); fields its actions need are empty
 * (`incomplete`, their labels); the app's gate says why not (`blocked`, its words); or it is offered other cases than
 * the one asked (`offers`, their verbs), or none.
 */
export type SheetActionCantWord =
    | { why: "readOnly" | "unread" }
    | { why: "incomplete"; fields: readonly string[] }
    | { why: "blocked"; reason: string }
    | { why: "offers"; verbs: readonly string[] };

/**
 * The Sheet's message table — its own words, and the editing session's
 * ({@link EditingMessages}, #879: the history bar and the draft issues), so a
 * host translates the sheet's history bar where it translates the sheet.
 *
 * @remarks
 * Parameters named `count`, `from`, `to`, `total`, `loaded`, `rows`, `cols`,
 * `skipped`, `page` and `pages` are numbers already formatted for the locale;
 * `n` is the raw number beside them, for plural rules. `number` is a row's
 * number, as written. `noun` / `nouns` are the host's words for a group
 * (#844), `header` a column's header, `name` a view's name — the author's.
 */
export interface SheetMessages extends EditingMessages, PagedLoadingMessages, LockWords {
    // ── Counting ───────────────────────────────────────────────────────────
    /** A count of the host's groups — `3 plans`. */
    countNoun: (p: { n: number; count: string; noun: string; nouns: string }) => string;
    /** The word for a group when the sheet declares none. */
    groupNoun: () => string;
    /** Its plural. */
    groupNouns: () => string;

    // ── The toolbar (§7) ───────────────────────────────────────────────────
    /** The lens's count line — `3 matches`. */
    lensCount: (p: { n: number; count: string }) => string;
    /** The badge on a paged sheet's narrowing chrome, which sees only the loaded rows. */
    scopeBadge: () => string;
    /** The key search's icon — what a toolbar short of room folds its box to — and the head of the popover it opens the box in (#1221). */
    keySearch: () => string;
    /** The key search's icon and popover head once the views fold into it, over the search box — the row's last rung (#1345). */
    keySearchViews: () => string;
    /**
     * A row the key search lists that the rail's narrowing hides — `JOB-10001 · hidden by the filters` (#1398, CL10) —
     * until e3 has said which of the `rows` source's choices hide it: a pick of it then clears every one, and goes to the row.
     */
    keySearchHidden: (p: { key: string }) => string;
    /**
     * The same row once e3 has said which choices hide it — `JOB-10001 · hidden by Status: Ready — picking it clears that
     * filter`: a pick of it clears them and goes to the row, every other choice kept. `filters` are those choices and
     * `also` any the pick clears with them, a choice that cannot stand without one of them — each as the rail words it
     * (`Status: Ready`).
     */
    keySearchHiddenBy: (p: { key: string; filters: readonly string[]; also: readonly string[] }) => string;

    // ── The view tabs (B§8) ────────────────────────────────────────────────
    /** The tablist's accessible name. */
    tabList: () => string;
    /** The whole-sheet tab. */
    tabAll: () => string;
    /** The whole-sheet tab's hover title. */
    tabAllTitle: () => string;
    /** A view's hover title: what it narrows by, and the gestures it takes. */
    viewTitle: (p: { scope: SheetScopeWord; query: string }) => string;
    /** A new view's name when there is no query to name it from — stored with the view. */
    viewName: (p: { seq: string }) => string;
    /** The rename box's accessible name. */
    tabRename: () => string;
    /** The dirty dot's title. */
    tabDirty: () => string;
    /** A tab's close control. */
    tabClose: () => string;
    /** The folded tabs' menu button — `+2`. */
    tabMore: (p: { n: number; count: string }) => string;
    /** The members past a cell's one line (east-workspace#1741) — `+2`. */
    chipsMore: (p: { n: number; count: string }) => string;
    /** A chip's × in a link editor (east-workspace#1741): what it removes, as its accessible name. */
    chipRemove: (p: { member: string }) => string;
    /** The same button's accessible name. */
    tabMoreName: (p: { n: number; count: string }) => string;
    /** The same button's title. */
    tabMoreTitle: () => string;
    /** `+ tab`'s label. */
    tabAdd: () => string;
    /** `+ tab`'s accessible name. */
    tabAddName: () => string;
    /** `+ tab`'s title — with a query set, or without one. */
    tabAddTitle: (p: { query: boolean }) => string;
    /** The strip folded into one chip (#1221): its accessible name, naming the open view — `Views: All`. */
    tabMenuName: (p: { name: string }) => string;
    /** Its title. */
    tabMenuTitle: () => string;
    /** The chip's menu item that closes the open view — `Close "Spraying"`. */
    tabCloseView: (p: { name: string }) => string;

    // ── The history bar and the draft issues: the editing session's
    // (`EditingMessages`) ────────────────────────────────────────────────────

    // ── The header ─────────────────────────────────────────────────────────
    /** The row numbers' column head. */
    headerNumber: () => string;
    /** The fold-all's accessible name — `Fold 3 plans`. */
    foldAll: (p: { folded: boolean; groups: string }) => string;
    /** The fold-all's title. */
    foldAllTitle: (p: { folded: boolean; groups: string; noun: string }) => string;
    /** The band title's column, where a column names it (the strip, a band cell's title). */
    titleColumn: () => string;

    // ── Rows ───────────────────────────────────────────────────────────────
    /** A row's name — its gutter's accessible name. */
    rowName: (p: { number: string }) => string;
    /** A line's name in its group. */
    lineName: (p: { number: string; group: string }) => string;
    /** A row's gutter title — with the copilot's fill waiting on it, or not. */
    rowTitle: (p: { fills: boolean }) => string;
    /** A row's checkbox. */
    selectRow: (p: { number: string; group: string | undefined }) => string;
    /** A line's sub-row chevron's accessible name. */
    subRows: (p: { open: boolean; n: number; count: string; line: string }) => string;
    /** Its title. */
    subRowsTitle: (p: { open: boolean; n: number; count: string; noun: string }) => string;
    /** The gutter's fill button. */
    fillRow: () => string;
    /** Its title. */
    fillRowTitle: () => string;
    /** A new row's discard button. */
    discardRow: () => string;
    /**
     * A folded gutter's row-actions button (#1215), its accessible name —
     * `Actions — row 3`. Its menu's items are the words of the controls it
     * holds: the gutter's decisions and the insertion strip's inserts.
     */
    rowActions: (p: { what: string }) => string;
    /** Its title — and, when its row moves, that a drag on it moves the row. */
    rowActionsTitle: (p: { movable: boolean }) => string;
    /** A fill's take button. */
    take: (p: { header: string }) => string;
    /** Its title — the fill's provenance, when it has one. */
    takeTitle: (p: { meta: string | undefined }) => string;
    /** A suggested row's name. */
    proposalName: (p: { number: string }) => string;
    /** Its gutter title — a native tooltip, so it names its buttons by their words, never by their icons (#1263). */
    proposalTitle: () => string;
    /** Its checkbox. */
    proposalSelect: () => string;
    /** Its add button. */
    proposalAccept: () => string;
    /** The add button's title. */
    proposalAcceptTitle: () => string;
    /** Its reject button. */
    proposalReject: () => string;
    /** The reject button's title. */
    proposalRejectTitle: () => string;
    /** An author check that reported a state without saying why. */
    issueAuthor: (p: { state: string }) => string;
    /** A row check that threw. */
    issueRowCheck: (p: { reason: string }) => string;
    /** A group check that threw. */
    issueGroupCheck: (p: { reason: string }) => string;
    /** The footer's line for an issue the history bar went to. */
    issueAt: (p: { where: string; message: string }) => string;
    /**
     * What a conflict's card says, after its place, of a conflict that stands at a day the sheet does not show
     * (east-workspace#1915, B3) — `not shown`: the card's label ends with it, in the warning ink.
     */
    conflictNotShown: () => string;
    /**
     * The same card's link, where the sheet's host can show that day — `Go to Dec 12`; `day` is its month and day, as the
     * locale writes them. Pressed, the host shows the day, and the sheet goes to the cell.
     */
    conflictGoToDay: (p: { day: string }) => string;

    // ── Failures ───────────────────────────────────────────────────────────
    // A run of rows not drawn yet says nothing (#1398, CL3); a failed one says so once, in the footer line's words
    // (`lineFailed`, `retryRange`, `PagedLoadingMessages`).
    /** A failed read's retry. */
    retry: () => string;
    /** Why the lens draws a record's rows as a failed band (#1349): which of them the narrowing holds disagrees with where e3 placed its rows — the record changed between the two reads. */
    lensChanged: () => string;
    /** A row that threw as it drew. */
    rowFailed: (p: { number: string; reason: string }) => string;
    /** A paged source that failed before anything landed. */
    noSource: (p: { reason: string }) => string;
    /** Why each marked cell of a row whose marks could not be read is locked (#1560): it stays locked until they are. */
    marksUnread: () => string;

    // ── Grouped rows (#740) ────────────────────────────────────────────────
    /** A band's rowheader — `plan 2, 5 lines`. */
    groupName: (p: { noun: string; number: string; n: number; count: string }) => string;
    /** Its gutter title. */
    groupTitle: (p: { noun: string }) => string;
    /** Its checkbox. */
    groupSelect: (p: { noun: string; title: string }) => string;
    /** A new group's discard button. */
    groupDiscard: (p: { noun: string }) => string;
    /** Its chevron's accessible name. */
    groupFold: (p: { folded: boolean; noun: string }) => string;
    /** Its chevron's title. */
    groupFoldTitle: (p: { folded: boolean }) => string;
    /** A group with no title. */
    untitled: () => string;
    /** A band cell's title — its column's header and its value. */
    bandCellTitle: (p: { header: string; value: string }) => string;

    // ── Insertion ──────────────────────────────────────────────────────────
    /** The insertion chips' group. */
    insertHere: () => string;
    /** The row chip's accessible name — a line on a grouped sheet. */
    insertRow: (p: { ordered: boolean; line: boolean }) => string;
    /** Its title. */
    insertRowTitle: (p: { ordered: boolean; line: boolean }) => string;
    /** The group chip's accessible name. */
    insertGroup: (p: { ordered: boolean; noun: string }) => string;
    /** Its title. */
    insertGroupTitle: (p: { ordered: boolean; noun: string }) => string;
    /** The insertion strip's group. */
    insertStrip: () => string;
    /** Insert above the selection. */
    insertAbove: () => string;
    /** Insert below it — or add one, in key order. */
    insertBelow: (p: { ordered: boolean }) => string;
    /** A new group. */
    insertNewGroup: (p: { noun: string }) => string;

    // ── The footer (B§9) ───────────────────────────────────────────────────
    /** A grouped sheet's count line — `3 plans · 14 lines`, and `· 2 loose rows` when rows stand between the groups (#846). */
    summary: (p: { groups: string; n: number; lines: string; nLoose: number; loose: string; nSub: number; subRows: string }) => string;
    // The footer's loading line over a paged source (#1398, CL3), in what the rail counts the rows in: `lineLoading`,
    // `lineFiltering`, `lineFailed` and `lineShort` (`PagedLoadingMessages`).
    // The key hints, the footer's and the strip's, name only the keys nobody would guess (east-workspace#1743): a key
    // every sheet takes — ⏎ to edit or commit, esc, the arrows, a click — goes unsaid, and a coarse pointer shows none.
    /** The key hint — a selected suggestion. */
    hintProposal: () => string;
    /** The key hint — the ring on a band. */
    hintBand: (p: { noun: string }) => string;
    /** The key hint — the ring on a line with sub rows. */
    hintSubRows: (p: { open: boolean; n: number; count: string; noun: string }) => string;
    /** The key hint — whole rows selected. */
    hintRows: (p: { n: number; count: string }) => string;
    /** How many whole rows are selected — `3 rows selected` — which that hint leads with: what the footer says of them where it names no key, on a coarse pointer. */
    hintRowsSelected: (p: { n: number; count: string }) => string;
    /** The key hint — fills waiting. */
    hintFills: () => string;
    /** The key hint — suggested rows waiting. */
    hintSuggestedRows: () => string;
    /** The key hint. */
    hintDefault: () => string;

    // ── The strip (B§9) ────────────────────────────────────────────────────
    /** What an empty field accepts — `START · accepts`. */
    stripAccepts: (p: { header: string }) => string;
    /** A link column's label, naming the half. */
    stripHalf: (p: { header: string; half: SheetHalfWord | undefined }) => string;
    /** The predicted members' label. */
    stripPredicted: (p: { header: string }) => string;
    /** The armed candidate's label — `⌥]` when there are others to step to. */
    stripArmed: (p: { header: string; many: boolean }) => string;
    /** The pending suggestions' label. */
    stripSuggested: () => string;
    /** A typed text no register member matches. */
    stripNoMatch: () => string;
    /** What a date field accepts. */
    stripDate: () => string;
    /** Its form. */
    stripDateForm: () => string;
    /** A date not yet whole. */
    stripIncomplete: () => string;
    /** What a number field accepts. */
    stripNumber: (p: { unit: boolean }) => string;
    /** A text that could not be read. */
    stripUnrecognised: () => string;
    /** Why a number field's text isn't taken, in the field's words for what it takes — `2.5 isn't a whole number` (#1585). */
    stripNotNumber: (p: { text: string; whole: boolean }) => string;
    /** What a custom column accepts when it says nothing. */
    stripValue: () => string;
    /** The days between the base column's date and this one. */
    stripDays: (p: { n: number; count: string }) => string;
    /** A predicted member's title. */
    stripAdd: (p: { label: string }) => string;
    /** The suggested rows chip — `+2 rows`. */
    stripRows: (p: { n: number; count: string }) => string;
    /** The pending rows' header. */
    stripRowsHeader: () => string;
    /** A provider still thinking. */
    stripPending: (p: { header: string }) => string;
    /** Its title. */
    stripPendingTitle: (p: { header: string }) => string;
    /** The keys — a menu with nothing armed. */
    stripKeysFilter: () => string;
    /** The keys — the armed candidate. */
    stripKeysTake: (p: { many: boolean; index: string; total: string }) => string;
    /** The keys — predicted members. */
    stripKeysPredicted: () => string;
    /** The keys — a link's armed candidate. */
    stripKeysLinkTake: (p: { many: boolean; index: string; total: string; single: boolean }) => string;
    /** The keys — a link half with nothing to offer. */
    stripKeysLinkAdd: (p: { single: boolean }) => string;
    /** Where the armed candidate stands among them — `2 of 9` — which its keys lead with: what the strip says of it where its keys don't show. */
    stripCount: (p: { index: string; total: string }) => string;
    /** The keys — the pending suggestions. */
    stripKeysSuggested: () => string;
    /** The keys — a resting cell's detail: ⏎ to the wanted date behind one that has happened, and none for any other. */
    stripKeysDetail: (p: { date: boolean }) => string;
    /** The pager's title. */
    stripPager: (p: { n: number; count: string; page: string; pages: string }) => string;
    /** The pager's page — `1/3`. */
    stripPage: (p: { page: string; pages: string }) => string;
    /** The pager's back button. */
    stripPrevious: () => string;
    /** The pager's forward button. */
    stripNext: () => string;

    // ── The editor (B§4.4) ─────────────────────────────────────────────────
    /** An enum's list with nothing in it. */
    editorNoOptions: () => string;
    /** A date's time box. */
    editorTime: () => string;
    /** Its placeholder. */
    editorTimePlaceholder: () => string;
    /** A locked half's warning, in the editor. */
    editorLocked: (p: { half: SheetHalfWord }) => string;
    /** The register editor's badge over its candidates — `2/5`. */
    editorBadge: (p: { index: string; total: string }) => string;
    /** Label shown on an unset optional variant cell trigger. */
    variantNotSet: () => string;
    /** Placeholder summary shown on an empty struct/nested variant subcell. */
    variantSet: () => string;
    /** Apply button label in the inline variant form popover. */
    variantApply: () => string;
    /** Accessible label on a variant column's tag trigger. */
    variantTypeLabel: (p: { header: string }) => string;
    /** Accessible label on a variant column's tag listbox. */
    variantOptionsLabel: (p: { header: string }) => string;
    /** Placeholder shown in an empty editable calculated cell. */
    calculatedEmpty: () => string;
    /** Default heading above the read-only calculated output preview well. */
    calculatedOutputLabel: () => string;
    /** Default primary commit button label in a calculated cell editor. */
    calculatedApply: () => string;
    /** Current stored cell value badge inside the calculator popover header. */
    calculatedCurrent: (p: { value: string }) => string;
    /** Prompt shown in the output well while named required inputs are still empty. */
    calculatedNeeds: (p: { fields: readonly string[] }) => string;
    /** Fallback prompt shown in the output well when inputs are incomplete. */
    calculatedMissingInputs: () => string;
    /** Fallback message shown when a calculated formula returns an empty invalid reason. */
    calculatedInvalidDefault: () => string;
    /** Details inspector button label for an empty calculated cell. */
    calculatedCalculate: () => string;
    /** Details inspector button label for a calculated cell with an existing value. */
    calculatedRecalculate: () => string;
    /** Subline shown under the output preview when a manual override replaces a valid calculated value. */
    calculatedOverrideReplaces: (p: { value: string }) => string;
    /** Subline shown under the output preview when a manual override is active while formula inputs are empty or invalid. */
    calculatedOverrideActive: () => string;

    // ── Links (B§4) ────────────────────────────────────────────────────────
    /** An empty live half's label. */
    halfLabel: (p: { half: SheetHalfWord }) => string;
    /** A live half's title. */
    halfTitle: (p: { half: SheetHalfWord }) => string;
    /** A locked half's title — `Routing has no source · in place`. */
    halfNone: (p: { driver: string; half: SheetHalfWord; lock: string | undefined }) => string;
    /** The row whose driver says nothing, in a message about it. */
    thisRow: () => string;
    /** A counted member's count in the kind it resolves to — `4 machines`. */
    countedMembers: (p: { n: number; count: string; kind: string | undefined }) => string;
    /** A counted member names no one in particular. */
    unassigned: () => string;
    /** A range's span — `6 machines`. */
    rangeSpan: (p: { n: number; count: string; kind: string | undefined }) => string;
    /** A range candidate's meta — `→ 6 machines: R2140, …`. */
    candidateRange: (p: { n: number; count: string; kind: string; names: string }) => string;
    /** The enumerate alternative's meta. */
    candidateEnumerate: (p: { n: number; count: string }) => string;
    /** The placeholder candidate's meta. */
    candidateTbc: () => string;
    /** The predicted counted member's enumerate alternative. */
    enumerateInstead: () => string;
    /** A kind that resolves by code, in the grammar line. */
    grammarCode: (p: { kind: string }) => string;
    /** The counted form, in the grammar line. */
    grammarCounted: () => string;
    /** A range, in the grammar line. */
    grammarRange: () => string;
    /** The arity line (B§4.6) — `4 × CNC router implied · 3 named so far`. */
    arity: (p: { count: string; key: string; named: string; state: SheetArityWord }) => string;
    /** The `exists` check's flag. */
    notInRegister: (p: { key: string }) => string;

    // ── Dates at a level (#844) ────────────────────────────────────────────
    /** A level's tag beside the date. */
    whenTag: (p: { level: SheetLevelWord }) => string;
    /** What a level accepts. */
    whenAccepts: (p: { level: SheetLevelWord }) => string;
    /** The forms it takes. */
    whenAcceptsForms: (p: { level: SheetLevelWord }) => string;
    /** An actual instant's tag — `+2d`, `−3h`, or on time. */
    actualTag: (p: { tone: SheetToneWord; n: number; count: string; unit: "d" | "h" }) => string;
    /** The same in words — `3 hours late`. */
    actualWords: (p: { tone: SheetToneWord; n: number; count: string; unit: "d" | "h" }) => string;
    /** When the work happened. */
    detailHappened: (p: { when: string }) => string;
    /** A date that has happened with nothing wanted. */
    detailNoWanted: () => string;
    /** Its title. */
    detailHappenedTitle: (p: { when: string }) => string;
    /** The wanted date. */
    detailWanted: (p: { text: string; tag: string }) => string;
    /** The title of a date that has happened against a wanted one. */
    detailTitle: (p: { when: string; text: string; tag: string; words: string }) => string;

    // ── What each gesture leaves (the footer's message) ────────────────────
    /** A row, as a message names it — `row 4`, `line 3 of Bay 2 week 8`. */
    rowRef: (p: { line: boolean; number: string; title: string | undefined; noun: string }) => string;
    /** A group opened. */
    noticeGroupOpened: (p: { noun: string }) => string;
    /** A group folded. */
    noticeGroupFolded: (p: { noun: string }) => string;
    /** Every group opened. */
    noticeGroupsOpened: (p: { groups: string }) => string;
    /** Every group folded. */
    noticeGroupsFolded: (p: { groups: string }) => string;
    /** Every line's sub rows shown. */
    noticeSubRowsShownAll: (p: { n: number; count: string; noun: string }) => string;
    /** Every line's sub rows hidden. */
    noticeSubRowsHidAll: (p: { noun: string }) => string;
    /** A line's sub rows shown. */
    noticeSubRowsShown: (p: { n: number; count: string }) => string;
    /** A line's sub rows hidden. */
    noticeSubRowsHid: () => string;
    /** Members added to a link half. */
    noticeMembersAdded: (p: { n: number; count: string }) => string;
    /** Members removed from a link half. */
    noticeMembersRemoved: (p: { n: number; count: string }) => string;
    /** Predicted members taken. */
    noticePredictedTaken: (p: { n: number; count: string }) => string;
    /** A hop into a locked half. */
    noticeLockedHalf: (p: { driver: string }) => string;
    /** An editor whose row left the sheet closed (#877). */
    noticeRowLeft: () => string;
    /** An editor whose column the grid no longer draws closed. */
    noticeColumnLeft: () => string;
    /** A view saved — with a query, or without one. */
    noticeTabSaved: (p: { name: string; query: boolean }) => string;
    /** A view closed — the active one, or another. */
    noticeTabClosed: (p: { name: string; active: boolean }) => string;
    /** A view updated to the current search. */
    noticeTabUpdated: (p: { name: string }) => string;
    /** A view's search reverted. */
    noticeTabReverted: () => string;
    /** A fill taken. */
    noticeFillTaken: (p: { column: string; meta: string | undefined }) => string;
    /** A row filled. */
    noticeRowFilled: (p: { n: number; count: string; row: string }) => string;
    /** A suggested row taken. */
    noticeProposalTaken: (p: { label: string | undefined; more: boolean }) => string;
    /** A suggested row rejected. */
    noticeProposalRejected: (p: { to: string | undefined; from: string | undefined }) => string;
    /** A fill dismissed. */
    noticeFillDismissed: (p: { column: string }) => string;
    /** A selected suggestion let go. */
    noticeProposalDeselected: () => string;
    /** The row fill dismissed. */
    noticeRowFillDismissed: () => string;
    /** Rows, lines or groups deleted — `again`: the group is left empty, ⌫ again removes it. */
    noticeDeleted: (p: { n: number; count: string; what: "rows" | "lines" | "groups"; noun: string; nouns: string; again: boolean }) => string;
    /**
     * A paste — `wrote` whether any cell took it; `controls` the cells holding a control it passed by, which take no paste —
     * action cells (T7), button cells (east-workspace#1915) — how many of each, in the noun the count is said in
     * (`· 1 button cell skipped`); `why` the first cell it skipped was left as it was, in
     * {@link SheetMessages.cellRefused}'s words, where it says.
     */
    noticePasted: (p: { rows: string; cols: string; n: number; skipped: string; wrote: boolean; controls: readonly SheetControlCountWord[]; why: string | undefined }) => string;
    /**
     * A paste that filled the range (east-workspace#1915) — one cell over every cell of it, or one row over each of its
     * rows — `Filled 8×1 from clipboard`: `rows`×`cols` the range, `wrote` whether any cell took it, `n` the cells it left
     * as they were, and `why` the first was left, in {@link SheetMessages.cellRefused}'s words, where it says.
     */
    noticeFilled: (p: { rows: string; cols: string; n: number; skipped: string; wrote: boolean; why: string | undefined }) => string;
    /**
     * Rows filled from the rows beside them (east-workspace#1915) — the fill handle dragged down or up, or ⌘D — `Filled
     * down 5×1 from Press 1`, `Filled up 4×2 from Press 5–Press 6`: `up` whether it filled the rows above its source,
     * `rows`×`cols` the rows and columns it filled, `from` and `to` its source's first and last rows as the sheet names
     * them (`to` none for a source of one row), and the rest as {@link SheetMessages.noticeFilled}'s — a row its column's
     * options rule does not offer the member copied among those left: `· 1 skipped — Line doesn't offer Assembly on that
     * row`.
     */
    noticeFilledRows: (p: { up: boolean; rows: string; cols: string; from: string; to: string | undefined; n: number; skipped: string; wrote: boolean; why: string | undefined }) => string;
    /** Why a gesture left a cell as it was — `Mon can't be left empty`, `locked: Booked centrally`. */
    cellRefused: (p: SheetCellRefusalWord) => string;
    /** A clear that left `n` cells as they were beside the `nCleared` it cleared, and why the first was — `Nothing cleared — Mon can't be left empty`. */
    noticeClearRefused: (p: { n: number; count: string; nCleared: number; cleared: string; why: string }) => string;
    /** An edit its cell would not take, and why — `Mon can't be left empty — the edit was not kept`. */
    noticeEditRefused: (p: { why: string }) => string;
    /** A copy. */
    noticeCopied: (p: { rows: string; cols: string }) => string;
    /** A new row discarded. */
    noticeDiscarded: () => string;
    /** A new row. */
    noticeNewRow: () => string;
    /** A new group. */
    noticeNewGroup: (p: { noun: string }) => string;
    /** A new entry's key the app's `newKey` gave is taken already (#1536) — `The new key 7 is taken`: nothing was drafted. */
    noticeKeyTaken: (p: { key: string }) => string;
    /** The app's `newKey` threw (#1536): nothing was drafted. */
    noticeKeyFailed: (p: { reason: string }) => string;
    /**
     * New rows given new keys as they were saved (#1583): another save had added rows under the keys the sheet gave them —
     * `J-104 was taken by another save — the new row is J-105`; `from` and `to` the first's keys, `n` how many.
     */
    noticeRenumbered: (p: { from: string; to: string; n: number; count: string }) => string;
    /** A new row, line or group (`noun`) the app left a field of empty, one no person can set (#1536) — `Can't add a row — the app gives no Serial`: nothing was drafted. */
    noticeCantAdd: (p: { what: "row" | "line" | "group"; noun: string; label: string }) => string;

    // ── The builder (#1184) ────────────────────────────────────────────────
    /** The library pane's name. */
    libraryPane: () => string;
    /** A library tab — the author names their own tabs. */
    libraryTab: (p: { tab: "rows" | "columns" }) => string;
    /** A library tab's empty state: its title — `No templates`, `Nothing in Crews` (#1186, SB37); `name` is an author's tab's. */
    libraryEmpty: (p: { tab: SheetLibraryTabWord; name: string }) => string;
    /** The line under it. */
    libraryEmptyHint: (p: { tab: SheetLibraryTabWord; name: string }) => string;
    /** What a library tab's search box counts its cards as — `template`, `templates`. */
    libraryNoun: (p: { tab: SheetLibraryTabWord; n: number }) => string;
    /** What a library tab's cards are grouped by: its grouping control's words. */
    libraryGroupBy: (p: { tab: SheetLibraryTabWord }) => string;
    /** A group template's line count, on its card — `4 lines` (SB33). */
    templateLines: (p: { n: number; count: string }) => string;
    /** A column's kind, as the Columns tab names it (SB36). */
    columnKind: (p: { kind: SheetKind }) => string;
    /** A phone's Library (`Mobile Sheet Spec.md` SH11): what a tap on an author's card does — sets it on `target` — or, with nothing to set it on, what to select first. */
    libraryPhoneSet: (p: { target: string | undefined }) => string;
    /** …and on a template: adds it below `target`, or what to select first. */
    libraryPhoneAdd: (p: { target: string | undefined }) => string;
    /** The mark on the card the target holds now. */
    libraryPhoneCurrent: () => string;
    /** Over a phone's Columns: what stays pinned, where one does, and what a tap does. */
    libraryPhoneColumns: (p: { pinned: string | undefined }) => string;
    /** A phone's column row's kind, the pinned column's said so — `text · pinned`. */
    libraryPhoneKind: (p: { kind: string; pinned: boolean }) => string;
    /** A phone's column row's accessible name — `Go to Good`. */
    libraryPhoneGo: (p: { header: string }) => string;
    /** A column's eye: shown, hidden, or the last one shown, which stays. */
    columnEye: (p: { hidden: boolean; last: boolean }) => string;
    /** The inspector pane's name. */
    inspectorPane: () => string;
    /** An inspector tab. */
    inspectorTab: (p: { tab: SheetInspectorTabWord }) => string;
    /** What the inspector shows — `row 3`, `line 2 of WO-2201`, `order 4` — over its fields, and on the collapsed rail (#1188, SB46). */
    inspectorWhat: (p: { what: SheetInspectWord; number: string; title: string | undefined; noun: string }) => string;
    /** A phone's Details' eyebrow names what is selected alone — `line 2`, `row 3`, `order 4` — its group by its id after it (SH12). */
    inspectorPhoneWhat: (p: { what: SheetInspectWord; number: string; noun: string }) => string;
    /** A draft's chip: changed since the record held it, or never saved (SB47). */
    inspectorChip: (p: { state: "pending" | "new" }) => string;
    /** The lock on a row the upstream system owns, and its title. */
    inspectorOwned: () => string;
    /** A section's head: the issues, the sub rows, a group's lines — `2 issues`. */
    inspectorSection: (p: { section: "issues" | "subRows" | "lines"; n: number; count: string }) => string;
    /** An inspector gesture — `Duplicate`, `Add line`; on a band, `with` its lines (SB49). */
    inspectorAction: (p: { action: SheetInspectActionWord; header: string | undefined; withLines: boolean }) => string;
    /** A link or set field's Edit in sheet while its column is hidden (SB48). */
    inspectorHiddenColumn: (p: { header: string }) => string;
    /** Several rows selected (SB50) — `3 rows selected`, `5 lines selected`. */
    inspectorSeveral: (p: { n: number; count: string; lines: boolean }) => string;
    /** The bulk edit's column choice, and what it sets across the rows. */
    inspectorBulk: (p: { part: "column" | "pick" | "hint" }) => string;
    /** Nothing selected (SB51): a count's label — `rows`, `pending`, `issues`. */
    inspectorCount: (p: { what: "rows" | "pending" | "issues"; n: number }) => string;
    /** The record's last commit and who made it — `saved 14:02 by planner`; `undefined` before its first. */
    inspectorLastCommit: (p: { when: string | undefined; by: string | undefined }) => string;
    /** Nothing selected: three hints, by their place. */
    inspectorHint: (p: { n: 1 | 2 | 3 }) => string;
    /** A row whose entry is not read yet. */
    inspectorReading: () => string;
    /** The Issues tab with nothing to list: its title, and the line under it (SB53). */
    inspectorNoIssues: (p: { part: "title" | "hint" }) => string;
    /** An issue's place and field — `row 4 · Qty`. */
    inspectorIssueAt: (p: { where: string; field: string | undefined }) => string;
    /** An issue whose row the rail's narrowing hides, in its line — `hidden by the filters` — until e3 has said which choices: a click then clears every one. */
    inspectorIssueHidden: () => string;
    /** …and once it has, as the key search's line says it — `hidden by Status: Ready — picking it clears that filter` (`keySearchHiddenBy`). */
    inspectorIssueHiddenBy: (p: { filters: readonly string[]; also: readonly string[] }) => string;
    /** The footer's last save, from the record's commits — `saved 14:02` (SB22). */
    savedAt: (p: { when: string }) => string;
    /** The banner over an entry the record does not hold (SB15). */
    entryMissing: (p: { key: string }) => string;
    /** What the rail's summary counts a flat sheet's rows in where its `rows` source has no label of its own — `rows` (#1345); a grouped sheet's, in its groups' noun. */
    railRows: () => string;
    /** The banner over a source of the rail whose narrowing could not be read (#1345) — `Templates results unavailable`; `name` is the source's label, or what it is counted in. */
    sourceUnavailable: (p: { name: string }) => string;
    /** Why: its results moved while they were read. */
    sourceChanged: (p: { name: string }) => string;
    /** Why: its results could not be read. */
    sourceFailed: (p: { name: string }) => string;
    /** Where a drop lands, under its ghost (#1187, SB38) — `after row 3`. */
    dropPlace: (p: SheetDropPlaceWord) => string;
    /** The same place as a screen reader hears the drag layer name it — `the gap after row 3`. */
    dropPlaceName: (p: SheetDropPlaceWord) => string;
    /** An author's card dropped on a row or a band, under its ghost (SB61) — `→ row 3`. */
    dropOnto: (p: { what: string }) => string;
    /** Why a drop is refused where it rests, red under its ghost (SB38). */
    dropRefused: (p: SheetDropRefusalWord) => string;
    /** A row's grip, its accessible name — `Move row 3` (SB44). */
    dropGrip: (p: { what: string }) => string;
    /** Its title. */
    dropGripTitle: () => string;

    // ── The action column (#1475–#1479) ────────────────────────────────────
    /** An action cell with nothing taken and something offered (S8). */
    actionNotStarted: () => string;
    /** The ▾ part's accessible name (A2). */
    actionMore: () => string;
    /** A row whose draft lacks fields its actions need (T6) — `Fill Plan before taking an action`; `fields` are their labels. */
    actionIncomplete: (p: { fields: readonly string[] }) => string;
    /** The Menu's head over the direct actions (M5): how the author names the row, and its words beside it — `Step 30 · Fit`; neither, `Actions`. */
    actionMenuHead: (p: { name: string | undefined; title: string | undefined }) => string;
    /** The Menu's head over a choice's reasons (M5) — `Hold · reason`. */
    actionMenuChoice: (p: { verb: string }) => string;
    /** The popover's eyebrow (F4) — `Report · Step 30`. */
    actionFormEyebrow: (p: { verb: string; name: string | undefined }) => string;
    /** The popover's close button (F4). */
    actionFormClose: () => string;
    /** The popover's Cancel (F8). */
    actionFormCancel: () => string;
    /** What taking it writes (R5, F8) — `Sets Good 12 · Done 14:02`; nothing beside its field, `Sets nothing beside the action`. */
    actionSets: (p: { facts: readonly string[] }) => string;
    /** What a form's foot says while a required field is empty, in place of what it sets — `Needs Good parts`. */
    actionNeeds: (p: { fields: readonly string[] }) => string;
    /** The footer's line for ▾ on a range whose rows share no further case (T8). */
    actionRangeNothing: () => string;
    /** What a choice's preview says (R2) — `Pick a reason · sets …`. */
    actionPickReason: (p: { facts: readonly string[] }) => string;
    /** What a form's preview says (R2) — `Opens its form`. */
    actionOpensForm: () => string;
    /** The strip's label over an action (R2, R3) — `Report · Step 30`, or `Action · Step 30` for the ring's cell. */
    actionStripLabel: (p: { verb: string | undefined; name: string | undefined }) => string;
    /** The strip's line for the ring on an action cell (R3): its state and summary, then what it offers or why not. */
    actionStripState: (p: { state: string | undefined; summary: string; offers: readonly string[]; blocked: string | undefined; incomplete: readonly string[] | undefined; readOnly: boolean }) => string;
    /** The strip's keys hint on an action cell (R3). */
    actionStripKeys: () => string;
    /** The message a taken action leaves (T3) — `Completed Step 30 · set Good 12`. */
    noticeActionTaken: (p: { state: string; name: string | undefined; n: number; count: string; facts: readonly string[] }) => string;
    /** A phone's action bar: ← back to the row's actions (X7). */
    actionBarBack: () => string;
    /** A phone's action bar: the button listing the rest of the offer, past four (X6). */
    actionBarMore: () => string;
    /** A phone's action bar: ⌄ close (SH9). */
    actionBarClose: () => string;
    /** A phone's action bar over a row offered nothing further (SH9.1) — `No further actions · 24 good · done 08:42`. */
    actionBarNothing: (p: { summary: string }) => string;
    /**
     * An action not taken, and why — `Hold could not be taken — Press 6: nothing further to take`: its `updates` threw,
     * its value could not be read, or a row it was taken on may not take it now (`actionRowCant`). Nothing was drafted.
     */
    actionFailed: (p: { verb: string; reason: string }) => string;
    /**
     * Why a row may not take an action now, as the strip says it (R3) — `read only`, `fill Crew lead first`, the app's
     * own words, `offers Reopen`, `nothing further to take` (east-workspace#1915).
     */
    actionCant: (p: SheetActionCantWord) => string;
    /** A row that may not take an action, named, and why (east-workspace#1915) — `Press 6: nothing further to take`. */
    actionRowCant: (p: { name: string; why: string }) => string;

    // ── A phone's column pager (`Mobile Sheet Spec.md` SH1, SH2) ────────────
    /** The readout's lead — `Columns`, before the range in view. */
    pagerColumns: () => string;
    /** What follows the range — `of 3`. */
    pagerOf: (p: { n: number; total: string }) => string;
    /** The readout's accessible name — `Columns 1–2 of 3 · go to a column`. */
    pagerName: (p: { from: string; to: string; n: number; total: string }) => string;
    /** The step back a column. */
    pagerPrevious: () => string;
    /** The step on a column. */
    pagerNext: () => string;
    /** The jump menu's eyebrow. */
    pagerMenu: () => string;
    /** The Row column's head, and its item in the jump menu (SH2). */
    pagerRow: () => string;
    /** What the jump menu says the Row column holds, as it says each column's kind (SH2). */
    pagerRowKind: () => string;
    /** The jump menu's checkbox that adds the Row column (SH2). */
    pagerRowNumber: () => string;
    /** Its note. */
    pagerRowNumberNote: () => string;

    // ── A phone's cell editor (`Mobile Sheet Spec.md` SH10) ────────────────
    /** Its eyebrow: the column and the row — `Good · step 20 · Weld frame` as its action column names it, else `Good · line 2 of Frame assembly`. */
    cellEditorEyebrow: (p: { header: string; what: string }) => string;
    /** Its ⌄ close. */
    cellEditorClose: () => string;
    /** A number's − and + (SH10) — `Fewer Good`, `More Good`. */
    cellEditorStep: (p: { header: string; more: boolean }) => string;
    /** A time's Clear (SH10). */
    cellEditorClear: () => string;
    /** A time's help line (SH10). */
    cellEditorTimeHelp: () => string;
}

const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);

/** How many whole rows are selected — `3 rows selected`: a count, never a key. */
const rowsSelected = (n: number, count: string): string => `${count} ${plural(n, "row", "rows")} selected`;

/** Where the armed candidate stands among them — `2 of 9`: a count, never a key. */
const armedOf = (index: string, total: string): string => `${index} of ${total}`;

/** A row the rail's narrowing hides, by the choices that do — joined as the rail's `Replaces …` joins them — and what a pick of it clears: the hidden pick's English. */
const hiddenBy = hiddenByText;

/** What a fill left as it was, as a paste's notice says it — ` · 2 skipped — locked: owned upstream` — where it left any. */
const fillSkipped = (n: number, skipped: string, why: string | undefined): string =>
    (n > 0 ? ` · ${skipped} ${why !== undefined ? `skipped — ${why}` : "unrecognised"}` : "");

/** Why a row may not take an action now — the strip's words for it (R3), and a host's for the rows it acts on (east-workspace#1915). */
const actionCantText = (p: SheetActionCantWord): string => {
    switch (p.why) {
        case "readOnly": return "read only";
        case "unread": return "not read";
        case "incomplete": return `fill ${p.fields.join(", ")} first`;
        case "blocked": return p.reason;
        case "offers": return p.verbs.length > 0 ? `offers ${p.verbs.join(", ")}` : "nothing further to take";
    }
};

/** The English table — the default: the editing session's words, then the sheet's own. */
export const sheetMessages: SheetMessages = {
    ...editingMessages,
    ...pagedLoadingMessages,
    ...lockWords,
    countNoun: ({ n, count, noun, nouns }) => `${count} ${plural(n, noun, nouns)}`,
    groupNoun: () => "group",
    groupNouns: () => "groups",

    lensCount: ({ n, count }) => `${count} ${plural(n, "match", "matches")}`,
    scopeBadge: () => "loaded rows only",
    keySearch: () => "Search Records",
    keySearchViews: () => "Views and search",
    keySearchHidden: ({ key }) => `${key} · hidden by the filters`,
    keySearchHiddenBy: ({ key, filters, also }) => `${key} · ${hiddenBy(filters, also)}`,

    tabList: () => "Views",
    tabAll: () => "All",
    tabAllTitle: () => "Every row — the whole sheet",
    viewTitle: ({ scope, query }) => {
        const what = scope === "query" ? `"${query}"`
            : scope === "range" ? "a date window"
                : scope === "filter" ? "a filter"
                    : "no filter — the whole sheet";
        return `${what} · live · double-click renames · middle-click closes`;
    },
    viewName: ({ seq }) => `view ${seq}`,
    tabRename: () => "Rename tab",
    tabDirty: () => "Unsaved query — ⏎ updates this tab · esc reverts",
    tabClose: () => "Close tab",
    tabMore: ({ count }) => `+${count}`,
    chipsMore: ({ count }) => `+${count}`,
    chipRemove: ({ member }) => `Remove ${member}`,
    tabMoreName: ({ n, count }) => `${count} more ${plural(n, "view", "views")}`,
    tabMoreTitle: () => "More views",
    tabAdd: () => "tab",
    tabAddName: () => "New tab from this view",
    tabAddTitle: ({ query }) => (query
        ? "New tab from this search — its query, evaluated live"
        : "New tab — no filter yet; search inside it and ⏎ to scope it"),
    tabMenuName: ({ name }) => `Views: ${name}`,
    tabMenuTitle: () => "Switch views, or save this one as a new tab",
    tabCloseView: ({ name }) => `Close "${name}"`,

    headerNumber: () => "#",
    foldAll: ({ folded, groups }) => (folded ? `Open ${groups}` : `Fold ${groups}`),
    foldAllTitle: ({ folded, groups, noun }) => `${folded ? "Open" : "Fold"} ${groups} — ⌥ on a chevron, ⇧Space on a ${noun}`,
    titleColumn: () => "Title",

    rowName: ({ number }) => `Row ${number}`,
    lineName: ({ number, group }) => `Line ${number} of ${group}`,
    rowTitle: ({ fills }) => (fills ? "Click the number to select the row · the button fills it" : "Select whole row — delete removes it"),
    selectRow: ({ number, group }) => (group !== undefined ? `Select row ${number} in ${group}` : `Select row ${number}`),
    subRows: ({ open, n, count, line }) => `${open ? "Hide" : "Show"} the ${count} ${plural(n, "row", "rows")} under line ${line}`,
    subRowsTitle: ({ open, n, count, noun }) => `${open ? "Hide" : "Show"} the ${count} ${plural(n, "row", "rows")} under this line — Space · ⌥ every line in the ${noun}`,
    fillRow: () => "Fill this row",
    fillRowTitle: () => "Fill this row — ⌘⏎",
    discardRow: () => "Discard new row",
    rowActions: ({ what }) => `Actions — ${what}`,
    rowActionsTitle: ({ movable }) => (movable ? "Its actions — drag to move it" : "Its actions"),
    take: ({ header }) => `Take ${header}`,
    takeTitle: ({ meta }) => `Take — ${meta ?? "suggested"}`,
    proposalName: ({ number }) => `Suggested row ${number}`,
    proposalTitle: () => "Suggested row — Add adds it, Reject rejects it",
    proposalSelect: () => "Select this suggested row",
    proposalAccept: () => "Add this suggested row",
    proposalAcceptTitle: () => "Add this row to the plan — ⏎",
    proposalReject: () => "Reject this suggestion",
    proposalRejectTitle: () => "Reject — not offered after this activity again — ⌫",
    issueAuthor: ({ state }) => `Author check reports ${state}`,
    issueRowCheck: ({ reason }) => `Row readiness failed: ${reason}`,
    issueGroupCheck: ({ reason }) => `Group readiness failed: ${reason}`,
    issueAt: ({ where, message }) => `${where}: ${message}`,
    conflictNotShown: () => "not shown",
    conflictGoToDay: ({ day }) => `Go to ${day}`,

    retry: () => "Retry",
    lensChanged: () => "the record changed while they were read",
    rowFailed: ({ number, reason }) => `Row ${number} could not be drawn — ${reason}`,
    noSource: ({ reason }) => `NO ROWS — the paged source could not be read. ${reason} `,
    marksUnread: () => "Couldn't be read",

    groupName: ({ noun, number, n, count }) => `${noun} ${number}, ${count} ${plural(n, "line", "lines")}`,
    groupTitle: ({ noun }) => `Select the ${noun}'s lines — delete removes them`,
    groupSelect: ({ noun, title }) => `Select ${noun} ${title}`,
    groupDiscard: ({ noun }) => `Discard new ${noun}`,
    groupFold: ({ folded, noun }) => (folded ? `Open the ${noun}` : `Fold the ${noun}`),
    groupFoldTitle: ({ folded }) => (folded ? "Open — Space · ⌥ opens all" : "Fold — Space · ⌥ folds all"),
    untitled: () => "Untitled",
    bandCellTitle: ({ header, value }) => `${header} — ${value}`,

    insertHere: () => "Insert here",
    insertRow: ({ ordered, line }) => (ordered ? `Insert ${line ? "line" : "row"} before` : `Add ${line ? "line" : "row"}`),
    insertRowTitle: ({ ordered, line }) => (ordered ? `Insert a ${line ? "line" : "row"} here` : `Add a ${line ? "line" : "row"} in key order`),
    insertGroup: ({ ordered, noun }) => (ordered ? `New ${noun}` : `Add ${noun}`),
    insertGroupTitle: ({ ordered, noun }) => (ordered ? `Start a new ${noun} at the nearest ${noun} boundary` : `Add a ${noun} in key order`),
    insertStrip: () => "Row insertion",
    insertAbove: () => "Insert above",
    insertBelow: ({ ordered }) => (ordered ? "Insert below" : "Add row"),
    insertNewGroup: ({ noun }) => `New ${noun}`,

    summary: ({ groups, n, lines, nLoose, loose, nSub, subRows }) =>
        `${groups} · ${lines} ${plural(n, "line", "lines")}${nLoose > 0 ? ` · ${loose} loose ${plural(nLoose, "row", "rows")}` : ""}${nSub > 0 ? ` · ${subRows} sub ${plural(nSub, "row", "rows")}` : ""}`,
    hintProposal: () => "⏎ adds the selected row · ⌫ rejects it",
    hintBand: ({ noun }) => `⏎ renames the ${noun} · Space folds it · ⇧Space folds all`,
    hintSubRows: ({ open, n, count, noun }) => `Space ${open ? "hides" : "shows"} its ${count} sub ${plural(n, "row", "rows")} · ⇧Space every line's in the ${noun}`,
    hintRows: ({ n, count }) => `${rowsSelected(n, count)} · ⌫ deletes them · ⌘C copies`,
    hintRowsSelected: ({ n, count }) => rowsSelected(n, count),
    hintFills: () => "⇥ walks the fills · ⌘⏎ fills the row · ⌘⇧⏎ takes everything",
    hintSuggestedRows: () => "⏎ adds the next suggested row",
    hintDefault: () => "⌘C / ⌘V round-trips with Excel",

    stripAccepts: ({ header }) => `${header} · accepts`,
    stripHalf: ({ header, half }) => (half === undefined ? header : `${header} · ${half}`),
    stripPredicted: ({ header }) => `${header} · predicted`,
    stripArmed: ({ header, many }) => `${many ? "⌥] " : ""}${header}`,
    stripSuggested: () => "suggested",
    stripNoMatch: () => "no register match — kept as typed",
    stripDate: () => "a date",
    stripDateForm: () => "dd / mm / yyyy",
    stripIncomplete: () => "incomplete",
    stripNumber: ({ unit }) => (unit ? "number + unit" : "number"),
    stripUnrecognised: () => "unrecognised",
    stripNotNumber: ({ text, whole }) => `${text} isn't ${whole ? "a whole number" : "a number"}`,
    stripValue: () => "a value",
    stripDays: ({ n, count }) => `${count} ${plural(Math.abs(n), "day", "days")}`,
    stripAdd: ({ label }) => `Add ${label}`,
    stripRows: ({ n, count }) => `+${count} ${plural(n, "row", "rows")}`,
    stripRowsHeader: () => "rows",
    stripPending: ({ header }) => `${header} ⋯`,
    stripPendingTitle: ({ header }) => `${header} — thinking`,
    stripKeysFilter: () => "⌥↓ to pick",
    stripKeysTake: ({ many, index, total }) => `${many ? `${armedOf(index, total)} · ` : ""}⇥ take`,
    stripKeysPredicted: () => "⇥ one · ⌘→ all",
    stripKeysLinkTake: ({ many, index, total, single }) =>
        `${many ? `${armedOf(index, total)} · ` : ""}⇥ take · , next${single ? "" : " · > hops to the To half"} · ⌘→ rest`,
    stripKeysLinkAdd: ({ single }) => `, adds${single ? "" : " · > hops to the To half"}`,
    stripCount: ({ index, total }) => armedOf(index, total),
    stripKeysSuggested: () => "⇥ walk · ⌘⏎ row · ⌘⇧⏎ all",
    stripKeysDetail: ({ date }) => (date ? "⏎ edits the wanted date" : ""),
    stripPager: ({ count, page, pages }) => `${count} options · page ${page} of ${pages}`,
    stripPage: ({ page, pages }) => `${page}/${pages}`,
    stripPrevious: () => "Previous options",
    stripNext: () => "More options",

    editorNoOptions: () => "no options",
    editorTime: () => "Time",
    editorTimePlaceholder: () => "hh:mm",
    editorLocked: ({ half }) => `This ${half === "from" ? "source" : "destination"} is locked — anything here is kept but flagged`,
    editorBadge: ({ index, total }) => `${index}/${total}`,

    halfLabel: ({ half }) => half,
    halfTitle: ({ half }) => (half === "from" ? "From" : "To"),
    halfNone: ({ driver, half, lock }) => `${driver} has no ${half === "from" ? "source" : "destination"}${lock !== undefined ? ` · ${lock}` : ""}`,
    thisRow: () => "This row",
    countedMembers: ({ n, count, kind }) => (kind !== undefined ? `${count} ${n === 1 ? kind : pluralKind(kind)}` : count),
    unassigned: () => "unassigned",
    rangeSpan: ({ count, kind }) => `${count} ${kind !== undefined ? pluralKind(kind) : "members"}`,
    candidateRange: ({ count, kind, names }) => `→ ${count} ${pluralKind(kind)}: ${names}`,
    candidateEnumerate: ({ count }) => `enumerate · ${count} members`,
    candidateTbc: () => "to confirm",
    enumerateInstead: () => "name them now instead of leaving them to the scheduler",
    grammarCode: ({ kind }) => `${kind} code`,
    grammarCounted: () => "N x kind",
    grammarRange: () => "a range",
    arity: ({ count, key, named, state }) =>
        `${count} × ${key} implied · ${named} ${state === "short" ? "named so far" : state === "over" ? "named — more than the quantity needs" : "named"}`,
    notInRegister: ({ key }) => `${key} is not in the register`,

    whenTag: ({ level }) => (level === "week" ? "wk" : level),
    whenAccepts: ({ level }) => {
        switch (level) {
            case "week": return "a week — any day in it";
            case "day": return "a day";
            case "range": return "one end of the days it can run in";
            case "time": return "a day and a time";
        }
    },
    whenAcceptsForms: ({ level }) => {
        switch (level) {
            case "week": return "22/3 · fri · +7d · shown as its Monday";
            case "day": return "22/3 · fri · +3d";
            case "range": return "18/3 here, 22/3 at the other end";
            case "time": return "22/3 19:00 · fri 07:30";
        }
    },
    actualTag: ({ tone, count, unit }) => (tone === "on" ? "actual" : `${tone === "late" ? "+" : "−"}${count}${unit}`),
    actualWords: ({ tone, n, count, unit }) => (tone === "on" ? "on time"
        : `${count} ${unit === "d" ? plural(n, "day", "days") : plural(n, "hour", "hours")} ${tone}`),
    detailHappened: ({ when }) => `happened ${when}`,
    detailNoWanted: () => "no wanted date",
    detailHappenedTitle: ({ when }) => `Happened ${when} — no wanted date`,
    detailWanted: ({ text, tag }) => `wanted ${text} · ${tag}`,
    detailTitle: ({ when, text, tag, words }) => `Happened ${when} — wanted ${text} (${tag}) · ${words}`,

    rowRef: ({ line, number, title, noun }) => (line ? `line ${number} of ${title ?? `the ${noun}`}` : `row ${number}`),
    noticeGroupOpened: ({ noun }) => `Opened the ${noun}`,
    noticeGroupFolded: ({ noun }) => `Folded the ${noun} — Space or the chevron opens it`,
    noticeGroupsOpened: ({ groups }) => `Opened ${groups}`,
    noticeGroupsFolded: ({ groups }) => `Folded ${groups} — the corner, ⌥ on a chevron or ⇧Space opens them`,
    noticeSubRowsShownAll: ({ n, count, noun }) => `Showing the sub rows under ${count} ${plural(n, "line", "lines")} of the ${noun} — ⇧Space hides them`,
    noticeSubRowsHidAll: ({ noun }) => `Hid the sub rows under the ${noun}'s lines`,
    noticeSubRowsShown: ({ n, count }) => `Showing ${count} sub ${plural(n, "row", "rows")} under the line — Space hides them`,
    noticeSubRowsHid: () => "Hid the sub rows — Space shows them",
    noticeMembersAdded: ({ n, count }) => `Added ${count} ${plural(n, "member", "members")}`,
    noticeMembersRemoved: ({ n, count }) => `${count} ${plural(n, "member", "members")} removed`,
    noticePredictedTaken: ({ n, count }) => `Took ${count} predicted ${plural(n, "member", "members")}`,
    noticeLockedHalf: ({ driver }) => `${driver} has no destination — kept, but flagged`,
    noticeRowLeft: () => "The edited row left the sheet — its edit was not kept",
    noticeColumnLeft: () => "The edited column is no longer shown — its edit was not kept",
    noticeTabSaved: ({ name, query }) => (query
        ? `Saved tab "${name}" — a live view: rows that match join it as the sheet changes`
        : `Saved tab "${name}" — no filter; type a search and ⏎ to scope it`),
    noticeTabClosed: ({ name, active }) => (active ? `Closed "${name}" — back to the whole sheet` : `Closed "${name}"`),
    noticeTabUpdated: ({ name }) => `Tab "${name}" now saves this search`,
    noticeTabReverted: () => "Reverted to the tab's saved search",
    noticeFillTaken: ({ column, meta }) => `Took ${column} — ${meta ?? "suggested"}`,
    noticeRowFilled: ({ n, count, row }) => `Filled ${count} ${plural(n, "cell", "cells")} on ${row}`,
    noticeProposalTaken: ({ label, more }) => `Took ${label ?? "the suggested row"}${more ? " — next one suggested below" : ""}`,
    noticeProposalRejected: ({ to, from }) => `Rejected — ${to ?? "that row"} will not be suggested after ${from ?? "this"} again`,
    noticeFillDismissed: ({ column }) => `Dismissed — ${column} will not be suggested again on this row`,
    noticeProposalDeselected: () => "Deselected — esc again dismisses every suggestion",
    noticeRowFillDismissed: () => "Row fill dismissed — esc again for the suggested rows",
    noticeDeleted: ({ n, count, what, noun, nouns, again }) => {
        const deleted = what === "groups" ? `${count} ${plural(n, noun, nouns)}`
            : `${count} ${what === "lines" ? plural(n, "line", "lines") : plural(n, "row", "rows")}`;
        return `Deleted ${deleted}${again ? ` — ⌫ again removes the ${noun}` : ""}`;
    },
    noticePasted: ({ rows, cols, n, skipped, wrote, controls, why }) => (!wrote
        ? `Nothing pasted${why !== undefined ? ` — ${why}` : controls[0] !== undefined ? ` — ${withArticle(controls[0].noun)} cell takes no paste` : ""}`
        : `Pasted ${rows}×${cols} from clipboard${n > 0 ? ` · ${skipped} ${why !== undefined ? `skipped — ${why}` : "unrecognised"}` : ""}${controls
            .map((each) => ` · ${each.count} ${each.noun} ${plural(each.n, "cell", "cells")} skipped`).join("")}`),
    noticeFilled: ({ rows, cols, n, skipped, wrote, why }) => (!wrote
        ? `Nothing filled${why !== undefined ? ` — ${why}` : ""}`
        : `Filled ${rows}×${cols} from clipboard${fillSkipped(n, skipped, why)}`),
    noticeFilledRows: ({ up, rows, cols, from, to, n, skipped, wrote, why }) => (!wrote
        ? `Nothing filled${why !== undefined ? ` — ${why}` : ""}`
        : `Filled ${up ? "up" : "down"} ${rows}×${cols} from ${to === undefined ? from : `${from}–${to}`}${fillSkipped(n, skipped, why)}`),
    cellRefused: (p) => {
        switch (p.why) {
            case "locked": return `locked: ${p.words}`;
            case "readOnly": return `${p.header} is read only`;
            case "noClear": return `${p.header} can't be left empty`;
            case "action": return `${p.header} changes only through its actions`;
            case "opens": return `${p.header} is edited where ⏎ opens it`;
            case "owned": return `${p.header} is owned upstream`;
            case "folded": return `${p.header} is folded`;
            case "unread": return `${p.header} can't hold "${p.text}"`;
            case "notOffered": return `${p.header} doesn't offer ${p.member} on that row`;
        }
    },
    noticeClearRefused: ({ count, nCleared, cleared, why }) => (nCleared === 0 ? `Nothing cleared — ${why}`
        : `Cleared ${cleared} ${plural(nCleared, "cell", "cells")} · ${count} kept — ${why}`),
    noticeEditRefused: ({ why }) => `${why} — the edit was not kept`,
    noticeCopied: ({ rows, cols }) => `Copied ${rows}×${cols} to clipboard`,
    noticeDiscarded: () => "Discarded new row",
    noticeNewRow: () => "New row",
    noticeNewGroup: ({ noun }) => `New ${noun}`,
    noticeKeyTaken: ({ key }) => `The new key ${key} is taken`,
    noticeKeyFailed: ({ reason }) => `No new key could be made — ${reason}`,
    noticeRenumbered: ({ from, to, n, count }) => (n === 1 ? `${from} was taken by another save — the new row is ${to}`
        : `${count} new rows renumbered — their keys were taken by another save`),
    noticeCantAdd: ({ what, noun, label }) => {
        const entry = what === "group" ? noun : what;
        return `Can't add ${withArticle(entry)} — the app gives no ${label}`;
    },

    libraryPane: () => "Library",
    libraryTab: ({ tab }) => (tab === "rows" ? "Rows" : "Columns"),
    libraryEmpty: ({ tab, name }) => (tab === "rows" ? "No templates" : tab === "columns" ? "No columns" : `Nothing in ${name}`),
    libraryEmptyHint: ({ tab, name }) => (tab === "rows" ? "This sheet offers no rows or groups to drag in."
        : tab === "columns" ? "This sheet declares no columns."
            : `${name} lists nothing yet.`),
    libraryNoun: ({ tab, n }) => (tab === "rows" ? plural(n, "template", "templates")
        : tab === "columns" ? plural(n, "column", "columns") : plural(n, "card", "cards")),
    libraryGroupBy: ({ tab }) => (tab === "rows" ? "Category" : "Group"),
    templateLines: ({ n, count }) => `${count} ${plural(n, "line", "lines")}`,
    columnKind: ({ kind }) => kind,
    libraryPhoneSet: ({ target }) => (target === undefined ? "Select a row in the sheet, then tap a card here." : `Tap a card to set it on ${target}. On desktop you drag it there.`),
    libraryPhoneAdd: ({ target }) => (target === undefined ? "Select a row in the sheet, then tap a template here." : `Tap a template to add it below ${target}. On desktop you drag it there.`),
    libraryPhoneCurrent: () => "current",
    libraryPhoneColumns: ({ pinned }) => (pinned === undefined ? "Tap a column to go to it." : `${pinned} stays pinned. Tap a column to go to it.`),
    libraryPhoneKind: ({ kind, pinned }) => (pinned ? `${kind} · pinned` : kind),
    libraryPhoneGo: ({ header }) => `Go to ${header}`,
    columnEye: ({ hidden, last }) => (hidden ? "Hidden — click to show" : last ? "Shown — the last column shown stays" : "Shown — click to hide"),
    inspectorPane: () => "Inspector",
    inspectorTab: ({ tab }) => (tab === "details" ? "Details" : "Issues"),
    inspectorWhat: ({ what, number, title, noun }) => (what === "row" ? `row ${number}`
        : what === "line" ? `line ${number} of ${title ?? `the ${noun}`}` : `${noun} ${number}`),
    inspectorPhoneWhat: ({ what, number, noun }) => (what === "row" ? `row ${number}` : what === "line" ? `line ${number}` : `${noun} ${number}`),
    inspectorChip: ({ state }) => (state === "pending" ? "Pending" : "New"),
    inspectorOwned: () => "Owned upstream — its stamped cells are read only",
    inspectorSection: ({ section, n, count }) => (section === "issues" ? `${count} ${plural(n, "issue", "issues")}`
        : section === "subRows" ? `${count} sub ${plural(n, "row", "rows")}` : `${count} ${plural(n, "line", "lines")}`),
    inspectorAction: ({ action, header, withLines }) => {
        switch (action) {
            case "duplicate": return withLines ? "Duplicate with its lines" : "Duplicate";
            case "delete": return withLines ? "Delete with its lines" : "Delete";
            case "addLine": return "Add line";
            case "editInSheet": return "Edit in sheet";
            case "clear": return header === undefined ? "Clear" : `Clear ${header}`;
        }
    },
    inspectorHiddenColumn: ({ header }) => `${header} is hidden — show it from the library's Columns tab to edit it in the sheet`,
    inspectorSeveral: ({ n, count, lines }) => `${count} ${lines ? plural(n, "line", "lines") : plural(n, "row", "rows")} selected`,
    inspectorBulk: ({ part }) => (part === "column" ? "Set a column across them"
        : part === "pick" ? "Column" : "An edit sets it on every one, as one step the history undoes"),
    inspectorCount: ({ what, n }) => (what === "rows" ? plural(n, "row", "rows") : what === "pending" ? "pending" : plural(n, "issue", "issues")),
    inspectorLastCommit: ({ when, by }) => (when === undefined ? "Not saved yet" : by !== undefined && by !== "" ? `saved ${when} by ${by}` : `saved ${when}`),
    inspectorHint: ({ n }) => (n === 1 ? "Click a cell to see its row's every field here"
        : n === 2 ? "Click a row number to select it — shift-click to select several"
            : "Changes wait for Save; Undo takes back each one"),
    inspectorReading: () => "Reading the row…",
    inspectorNoIssues: ({ part }) => (part === "title" ? "No issues" : "Every change is complete — nothing stands in the way of Save."),
    inspectorIssueAt: ({ where, field }) => (field === undefined ? where : `${where} · ${field}`),
    inspectorIssueHidden: () => "hidden by the filters",
    inspectorIssueHiddenBy: ({ filters, also }) => hiddenBy(filters, also),
    savedAt: ({ when }) => `saved ${when}`,
    entryMissing: ({ key }) => `The record holds no entry "${key}" — the sheet is empty and read only until it does`,
    railRows: () => "rows",
    sourceUnavailable: ({ name }) => `${name.charAt(0).toUpperCase()}${name.slice(1)} results unavailable`,
    sourceChanged: ({ name }) => `${name.charAt(0).toUpperCase()}${name.slice(1)} results changed; retry the narrowing.`,
    sourceFailed: ({ name }) => `Could not load ${name} results`,
    dropPlace: (p) => {
        switch (p.place) {
            case "before": case "after": return `${p.place} ${p.what}`;
            case "start": return `at the start of ${p.what}`;
            case "end": return `at the end of ${p.what}`;
            case "sheetEnd": return "at the end";
            case "sorted": return `a new ${p.group ? p.noun : "row"} · in key order`;
        }
    },
    dropPlaceName: (p) => {
        switch (p.place) {
            case "before": case "after": return `the gap ${p.place} ${p.what}`;
            case "start": return `the start of ${p.what}`;
            case "end": return `the end of ${p.what}`;
            case "sheetEnd": return "the end of the sheet";
            case "sorted": return `a new ${p.group ? p.noun : "row"}, in key order`;
        }
    },
    dropOnto: ({ what }) => `→ ${what}`,
    dropRefused: (p) => {
        switch (p.why) {
            case "readOnly": return "The sheet is read only";
            case "ontoBand": return "Drop onto a band";
            case "insertGroup": return `No new ${p.nouns} here`;
            case "noGroupMove": return `The ${p.nouns} keep their place here`;
            case "insert": return `No new ${p.line ? "lines" : "rows"} here`;
            case "ontoRow": return `Drop onto a ${p.line ? "line" : "row"}`;
            case "noMove": return `${p.line ? "Lines" : "Rows"} keep their place here`;
            case "keyOrder": return `Key order places the ${p.group ? p.nouns : "rows"}`;
            case "column": return `${p.header} is read only here`;
            case "locked": return p.words;
            case "within": return `Lines move only within ${p.what}`;
            case "lineOut": return `A line stays in a ${p.noun}`;
        }
    },
    dropGrip: ({ what }) => `Move ${what}`,
    dropGripTitle: () => "Drag to move it to another seam",

    actionNotStarted: () => "not started",
    actionMore: () => "More actions",
    actionIncomplete: ({ fields }) => `Fill ${fields.join(", ")} before taking an action`,
    actionMenuHead: ({ name, title }) => (name === undefined && title === undefined ? "Actions" : [name, title].filter((t) => t !== undefined && t !== "").join(" · ")),
    actionMenuChoice: ({ verb }) => `${verb} · reason`,
    actionFormEyebrow: ({ verb, name }) => (name === undefined || name === "" ? verb : `${verb} · ${name}`),
    actionFormClose: () => "Close",
    actionFormCancel: () => "Cancel",
    actionSets: ({ facts }) => (facts.length === 0 ? "Sets nothing beside the action" : `Sets ${facts.join(" · ")}`),
    actionNeeds: ({ fields }) => `Needs ${fields.join(", ")}`,
    actionRangeNothing: () => "Nothing more is offered to every selected row",
    actionPickReason: ({ facts }) => (facts.length === 0 ? "Pick a reason" : `Pick a reason · sets ${facts.join(" · ")}`),
    actionOpensForm: () => "Opens its form",
    actionStripLabel: ({ verb, name }) => [verb ?? "Action", name].filter((t) => t !== undefined && t !== "").join(" · "),
    actionStripState: ({ state, summary, offers, blocked, incomplete, readOnly }) => {
        const what = actionCantText(readOnly ? { why: "readOnly" }
            : incomplete !== undefined ? { why: "incomplete", fields: incomplete }
                : blocked !== undefined ? { why: "blocked", reason: blocked }
                    : { why: "offers", verbs: offers });
        return [state ?? "not started", summary, what].filter((t) => t !== "").join(" · ");
    },
    actionStripKeys: () => "⏎ takes the next",
    noticeActionTaken: ({ state, name, n, facts }) => {
        const what = name === undefined || name === "" ? state : `${state} ${name}`;
        return n === 0 || facts.length === 0 ? what : `${what} · set ${facts.join(" · ")}`;
    },
    variantNotSet: () => "Not set",
    variantSet: () => "Set…",
    variantApply: () => "Apply",
    variantTypeLabel: ({ header }) => `${header} type`,
    variantOptionsLabel: ({ header }) => `${header} options`,
    calculatedEmpty: () => "Calculate…",
    calculatedOutputLabel: () => "Calculated value",
    calculatedApply: () => "Apply",
    calculatedCurrent: ({ value }) => `Current: ${value}`,
    calculatedNeeds: ({ fields }) => `Enter ${fields.join(", ")}`,
    calculatedMissingInputs: () => "Enter inputs to calculate",
    calculatedInvalidDefault: () => "Invalid inputs",
    calculatedCalculate: () => "Calculate",
    calculatedRecalculate: () => "Recalculate",
    calculatedOverrideReplaces: ({ value }) => `Overrides calculated ${value}`,
    calculatedOverrideActive: () => "Manual override",
    actionBarBack: () => "Back to the actions",
    actionBarMore: () => "More…",
    actionBarClose: () => "Close action bar",
    actionBarNothing: ({ summary }) => (summary === "" ? "No further actions" : `No further actions · ${summary}`),
    actionFailed: ({ verb, reason }) => `${verb} could not be taken — ${reason}`,
    actionCant: actionCantText,
    actionRowCant: ({ name, why }) => `${name}: ${why}`,

    pagerColumns: () => "Columns",
    pagerOf: ({ total }) => `of ${total}`,
    pagerName: ({ from, to, total }) => `Columns ${from}–${to} of ${total} · go to a column`,
    pagerPrevious: () => "Previous column",
    pagerNext: () => "Next column",
    pagerMenu: () => "Go to column",
    pagerRow: () => "Row",
    pagerRowKind: () => "number",
    pagerRowNumber: () => "Row number",
    pagerRowNumberNote: () => "off by default",

    cellEditorEyebrow: ({ header, what }) => `${header} · ${what}`,
    cellEditorClose: () => "Close editor",
    cellEditorStep: ({ header, more }) => `${more ? "More" : "Fewer"} ${header}`,
    cellEditorClear: () => "Clear",
    cellEditorTimeHelp: () => "24-hour time · digits fill a segment",
};

/** The app's words for what the sheet draws of its own, as the payload carries them (#1516). */
export type SheetVocabulary = SheetValue["vocabulary"];

/**
 * A table in the app's own words (#1516): each word the app gave over the table above it, wherever the table says it, and
 * the rest as they stood, so a host's translation stands where the app gave none.
 *
 * @param parent - The table above
 * @param v - The app's words
 * @returns The table
 */
export function sheetMessagesIn(parent: SheetMessages, v: SheetVocabulary): SheetMessages {
    const members = getSomeorUndefined(v.members);
    const unassigned = getSomeorUndefined(v.unassigned);
    const source = getSomeorUndefined(v.source);
    const destination = getSomeorUndefined(v.destination);
    const wanted = getSomeorUndefined(v.wanted);
    const actual = getSomeorUndefined(v.actual);
    const holds = (n: number): string | undefined => (members === undefined ? undefined : plural(n, members.one, members.other));
    /** A half, in the app's word where it gave one. */
    const halfWord = (half: SheetHalfWord): string | undefined => (half === "from" ? source : destination);
    const capital = (word: string): string => `${word.charAt(0).toUpperCase()}${word.slice(1)}`;
    /** The hop to the to half, in the key hints. */
    const hops = (text: string): string => (destination === undefined ? text : text.replace("the To half", `the ${capital(destination)} half`));
    return {
        ...parent,
        unassigned: () => unassigned ?? parent.unassigned(),
        rangeSpan: (p) => (p.kind === undefined && members !== undefined ? `${p.count} ${members.other}` : parent.rangeSpan(p)),
        candidateEnumerate: (p) => (members === undefined ? parent.candidateEnumerate(p) : `enumerate · ${p.count} ${members.other}`),
        noticeMembersAdded: (p) => (members === undefined ? parent.noticeMembersAdded(p) : `Added ${p.count} ${holds(p.n)}`),
        noticeMembersRemoved: (p) => (members === undefined ? parent.noticeMembersRemoved(p) : `${p.count} ${holds(p.n)} removed`),
        noticePredictedTaken: (p) => (members === undefined ? parent.noticePredictedTaken(p) : `Took ${p.count} predicted ${holds(p.n)}`),
        halfLabel: ({ half }) => halfWord(half) ?? parent.halfLabel({ half }),
        halfTitle: ({ half }) => { const word = halfWord(half); return word === undefined ? parent.halfTitle({ half }) : capital(word); },
        stripHalf: (p) => { const word = p.half === undefined ? undefined : halfWord(p.half); return word === undefined ? parent.stripHalf(p) : `${p.header} · ${word}`; },
        editorLocked: (p) => { const word = halfWord(p.half); return word === undefined ? parent.editorLocked(p) : `This ${word} is locked — anything here is kept but flagged`; },
        halfNone: (p) => { const word = halfWord(p.half); return word === undefined ? parent.halfNone(p) : `${p.driver} has no ${word}${p.lock !== undefined ? ` · ${p.lock}` : ""}`; },
        noticeLockedHalf: (p) => (destination === undefined ? parent.noticeLockedHalf(p) : `${p.driver} has no ${destination} — kept, but flagged`),
        stripKeysLinkTake: (p) => hops(parent.stripKeysLinkTake(p)),
        stripKeysLinkAdd: (p) => hops(parent.stripKeysLinkAdd(p)),
        actualTag: (p) => (p.tone === "on" && actual !== undefined ? actual : parent.actualTag(p)),
        stripKeysDetail: (p) => (p.date && wanted !== undefined ? `⏎ edits the ${wanted} date` : parent.stripKeysDetail(p)),
        detailNoWanted: () => (wanted === undefined ? parent.detailNoWanted() : `no ${wanted} date`),
        detailHappenedTitle: (p) => (wanted === undefined ? parent.detailHappenedTitle(p) : `Happened ${p.when} — no ${wanted} date`),
        detailWanted: (p) => (wanted === undefined ? parent.detailWanted(p) : `${wanted} ${p.text} · ${p.tag}`),
        detailTitle: (p) => (wanted === undefined ? parent.detailTitle(p) : `Happened ${p.when} — ${wanted} ${p.text} (${p.tag}) · ${p.words}`),
    };
}

const SheetMessagesContext = createContext<SheetMessages>(sheetMessages);

/**
 * The message table in effect — {@link sheetMessages} with every
 * {@link SheetMessagesProvider} above overriding it.
 *
 * @returns The table
 */
export function useSheetMessages(): SheetMessages {
    return useContext(SheetMessagesContext);
}

/** Props of {@link SheetVocabularyProvider}. */
export interface SheetVocabularyProviderProps {
    /** The app's words, the same object while they hold. */
    vocabulary: SheetVocabulary;
    /** The subtree they apply to. */
    children?: ReactNode;
}

/**
 * The app's own words for a sheet (#1516), over whatever table a host gives it.
 *
 * @param props - The words and the subtree
 * @returns The provider
 */
export function SheetVocabularyProvider({ vocabulary, children }: SheetVocabularyProviderProps) {
    const parent = useSheetMessages();
    const value = useMemo(() => sheetMessagesIn(parent, vocabulary), [parent, vocabulary]);
    return createElement(SheetMessagesContext.Provider, { value }, children);
}

/** Props of {@link SheetMessagesProvider}. */
export interface SheetMessagesProviderProps {
    /** The messages to override — any subset; the rest come from the table above. */
    messages: Partial<SheetMessages>;
    /** The subtree the overrides apply to. */
    children?: ReactNode;
}

/**
 * Override the Sheet's words for a subtree — a translation, or a house style.
 * Providers nest: each overrides the table the one above it resolved.
 *
 * @remarks
 * The overrides are read by identity: define them once (module scope, or a
 * memo), as below. A new object on every render hands every sheet beneath a
 * new table, and each re-derives all of its words.
 *
 * @param props - The overrides and the subtree
 * @returns The provider
 *
 * @example
 * ```tsx
 * const GERMAN: Partial<SheetMessages> = {
 *     tabAll: () => "Alle",
 *     scopeBadge: () => "nur geladene Zeilen",
 *     lineLoading: ({ noun, from, to }) => (from === undefined || to === undefined ? [`${noun} werden geladen…`] : [`${noun} `, { strong: `${from}–${to}` }, " werden geladen"]),
 * };
 *
 * <I18nProvider locale="de-DE">
 *     <SheetMessagesProvider messages={GERMAN}>
 *         <EastChakraComponent value={sheet} />
 *     </SheetMessagesProvider>
 * </I18nProvider>
 * ```
 */
export function SheetMessagesProvider({ messages, children }: SheetMessagesProviderProps) {
    const parent = useSheetMessages();
    const value = useMemo(() => ({ ...parent, ...messages }), [parent, messages]);
    return createElement(SheetMessagesContext.Provider, { value }, children);
}
