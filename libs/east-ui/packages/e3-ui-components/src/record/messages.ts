/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Record's own words (`Record - DX Proposal.md` SL1, ST8, EM1, C1–C10,
 * FR5, FR6, AD1–AD7, SP1–SP6, FT1, IN2–IN4, IN7–IN9): its select column's,
 * a new row's required cell's, its empty state's, its cells' — their hovers,
 * an age's, an audit's, a sparkline's and a meter's, the words for no one and for no value where a
 * column gives none, and a mark's after a cell's own — and its toolbar's, its status line's, its strip's, its
 * footer's, its inspector's, its Columns pane's (east-workspace#1844, A6), a folded column group's (A7), its held columns' (east-workspace#1915, B1), its cases on the ticked rows' (B5) and its button cells' (B4), each in the Record's word for its rows. Every
 * other word it shows is the Sheet's, but the message of an empty field a new
 * row needs, which the Record says its own way in the Sheet's place.
 *
 * @packageDocumentation
 */

import { withArticle } from "../shared/article.js";

/** What an age counts. */
type AgeUnit = "hours" | "days" | "weeks";

/** An age's unit, one and many. */
const UNITS: Readonly<Record<AgeUnit, readonly [string, string]>> = {
    hours: ["hour", "hours"],
    days: ["day", "days"],
    weeks: ["week", "weeks"],
};

/** A count of rows in the Record's word for them, one and many: `1 person`, `2 people`. */
function counted(p: { n: number; count: string; noun: string; nouns: string }): string {
    return `${p.count} ${p.n === 1 ? p.noun : p.nouns}`;
}

/** Names in a line of words: `Hall`, `Hall and Status`, `Hall, Crew lead and Status`. */
function listed(names: readonly string[]): string {
    return names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** The end of the grid a column is held at, in words. */
function endOf(side: "start" | "end"): string {
    return side === "start" ? "left" : "right";
}

/** A count of holds waiting: `1 hold waits`, `3 holds wait`. */
function holdsWaiting(n: number, count: string): string {
    return `${count} ${n === 1 ? "hold waits" : "holds wait"}`;
}

/** A count of changes: `1 change`, `3 changes`. */
function changesOf(n: number, count: string): string {
    return `${count} ${n === 1 ? "change" : "changes"}`;
}

/** What an Apply sends (AD4): the fields it changes and on how many rows the record holds, the rows it adds, and those it deletes. */
export interface RecordTally {
    /** How many fields it changes on rows the record holds. */
    readonly changes: number;
    /** On how many of them. */
    readonly changed: number;
    /** How many new rows. */
    readonly added: number;
    /** How many rows it deletes. */
    readonly deleted: number;
}

/**
 * Why a meter draws no share (east-workspace#1730): its max not read; not readable, the app's max or tone having thrown
 * over the row; no finite number, or 0 or below — or its value no finite number.
 */
export type RecordMeterNoShare = "unread" | "failed" | "max" | "low" | "value";

/** Why a meter draws no share, in words. */
const NO_SHARE: Readonly<Record<RecordMeterNoShare, string>> = {
    unread: "its max is not read",
    failed: "its max or tone could not be read",
    max: "its max is not a finite number",
    low: "its max is 0 or below",
    value: "its value is not a finite number",
};

/** A line's words, parts of them in the line's strong ink: the footer's `N of M people`, its N strong. */
export type RecordLineText = readonly (string | { readonly strong: string })[];

/** The Record's message table. */
export interface RecordMessages {
    /** The header's box: every row shown ticked, it unticks them all. */
    tickAll: (p: { all: boolean }) => string;
    /** A row's box, by the row's name. */
    tickRow: (p: { name: string; ticked: boolean }) => string;
    /** A new row's empty cell a person must fill. */
    required: (p: { header: string }) => string;
    /** Nothing shown: the rail's search matches no row — else its filters. */
    emptyTitle: (p: { nouns: string; query: boolean }) => string;
    /** Nothing shown: clears the search — else the filters. */
    emptyClear: (p: { query: boolean }) => string;
    /** A title's hover: the title, and the row's key. */
    titleTitle: (p: { title: string; id: string }) => string;
    /** A person cell with no one in it, where its column gives no words of its own. */
    unassigned: () => string;
    /** A cell with no value, where its column gives no words of its own. */
    absent: () => string;
    /** A cell's words — its hover, its strip's — with its mark's after them (#1560): `Competent · locked: licence`. */
    marked: (p: { text: string | undefined; words: string; lock: boolean }) => string;
    /** A cycle's or a toggle's hover: its column, the state it holds, and — while a draft changed it — the record's. */
    stateTitle: (p: { header: string; state: string; was: string | undefined }) => string;
    /** The dot of an age at its column's threshold. */
    stale: () => string;
    /** An age's hover: the count, and once it is stale, the threshold. */
    ageTitle: (p: { count: string; one: boolean; unit: AgeUnit; stale: boolean; threshold: string | undefined }) => string;
    /** An audit's verb and who, beside its date in blame mode. */
    auditMeta: (p: { verb: string; by: string }) => string;
    /** An audit's hover: when, to the minute, then the verb and who. */
    auditTitle: (p: { when: string; verb: string; by: string }) => string;
    /** An audit while the row's drafts change its fields. */
    pending: () => string;
    /** How many fields they change: `2 changes` in blame mode, `2` in date mode. */
    pendingMeta: (p: { count: string; one: boolean; blame: boolean }) => string;
    /** A pending audit's hover. */
    pendingTitle: (p: { count: string }) => string;
    /** A sparkline's hover (east-workspace#1729): its series' last value, and its range — each a number in the viewer's language. */
    sparklineTitle: (p: { last: string; min: string; max: string }) => string;
    /** A meter's hover (east-workspace#1730): its value, the row's max and the value's share of it — each in the viewer's language. */
    meterTitle: (p: { value: string; max: string; percent: string }) => string;
    /** A meter's hover where it draws no share (east-workspace#1730): its value, the row's max where it is a number, and why. */
    meterNoShare: (p: { value: string; max: string | undefined; why: RecordMeterNoShare }) => string;
    /** The rows, where the Record names them no other way: one and many. */
    rowNoun: () => { singular: string; plural: string };
    /** Add's words (FR6). */
    add: () => string;
    /** Add's hover: what it drafts. */
    addTip: (p: { noun: string }) => string;
    /** Delete's words (FR6). */
    delete: () => string;
    /** Delete's hover: how many rows it deletes, or how to choose them. */
    deleteTip: (p: { n: number; count: string }) => string;
    /** The status line once Add has drafted a row (AD1). */
    added: (p: { noun: string }) => string;
    /** The status line once Add drafted nothing: the field no person can set that the app left empty (AD2). */
    cantAdd: (p: { noun: string; label: string }) => string;
    /**
     * The status line once new rows took new keys as they were saved, another save having added rows under theirs
     * (#1583): the first's keys, and how many.
     */
    renumbered: (p: { from: string; to: string; n: number; count: string; noun: string; nouns: string }) => string;
    /** The status line once Delete has taken rows out (AD5). */
    deleted: (p: { n: number; count: string; noun: string; nouns: string }) => string;
    /** The status line once Undo has put deleted rows back (AD5). */
    restored: (p: { n: number; count: string; noun: string; nouns: string }) => string;
    /** The status line once Undo has taken a step back (AD7). */
    undid: () => string;
    /** The status line once Redo has taken a step again (AD7). */
    redid: () => string;
    /** The status line once Discard has dropped every draft (AD6). */
    discarded: (p: { n: number; count: string }) => string;
    /** The status line once Apply's batch is written (AD4): what it sent, each count in words by `count`. */
    applied: (p: { tally: RecordTally; count: (n: number) => string; noun: string; nouns: string }) => string;
    /** The status line once Issues has taken the ring to the first (AD3): the empty fields, or every issue where the app's refusals are among them. */
    issues: (p: { n: number; count: string; refused: boolean }) => string;
    /** The status line while rows are ticked (FR5). */
    selected: (p: { count: string; of: string }) => string;
    /**
     * …while some of them can't act (east-workspace#1915, B5-6): how many are ticked, of how many, and how many can't
     * act.
     */
    selectedCant: (p: { count: string; of: string; cant: string }) => string;
    /** …while every one of them may act and no case is offered to them all (B5-8), in the Record's word for a row. */
    selectedNothing: (p: { count: string; of: string; noun: string }) => string;
    /** The toolbar's group of the cases offered to the ticked rows (B5-2): the action column's header, and the rows' word. */
    casesGroup: (p: { column: string; nouns: string }) => string;
    /**
     * The footer's line while ticked rows can't act (B5-6): how many, strong, then each of them by its name and why — the
     * words its action cell's strip gives.
     */
    cantAct: (p: { cant: string; rows: readonly { readonly name: string; readonly why: string }[] }) => RecordLineText;
    /** …its short form, and its whole once more than three rows can't act, their cells saying why: how many, strong. */
    cantActShort: (p: { cant: string }) => RecordLineText;
    /** …its link, which unticks exactly those rows (B5-7). */
    untickThese: (p: { n: number; cant: string }) => string;
    /** Several ticked rows, as a case's form's head and a taken case's notice name them (B5-4, B5-9): `6 presses`. */
    severalRows: (p: { count: string; nouns: string }) => string;
    /** The footer's rows (FT1): the narrowing's, of the record's — the first strong. */
    shownOf: (p: { shown: string; total: string; n: number; noun: string; nouns: string }) => RecordLineText;
    /** The footer's stale note (FT1): how many rows the first age column with a threshold says are stale. */
    staleNote: (p: { count: string; threshold: string; unit: AgeUnit; one: boolean }) => string;
    // The strip's keys name only the keys nobody would guess (east-workspace#1743) — a cycle's and a toggle's, and the Undo
    // that takes a new row away; the ring's moves and ⏎ go unsaid, and a coarse pointer shows none.
    /** The strip over nothing (SP1): what a click on a cell's value does (east-workspace#1915), and on a row. */
    stripRest: (p: { steps: boolean; inspector: boolean }) => string;
    /** The strip's label over a cell holding a state (SP2): its column, and the state. */
    stripState: (p: { header: string; state: string }) => string;
    /** The strip over a cycle (SP2): the row, the state's name, what the record holds while a draft changed it, and — where it steps — where a click and a ⇧-click take it. */
    stripCycle: (p: { name: string; meta: string; was: string | undefined; next: string | undefined; previous: string | undefined }) => string;
    /**
     * A cycle's keys (SP2): Space steps, the members' one-key labels set, ⌫ sets the first — or, with no `first`, clears
     * the cell: a cycle whose value is optional (east-workspace#1844).
     */
    stripCycleKeys: (p: { set: string | undefined; first: string | undefined }) => string;
    /** The strip over a toggle or a boolean: the row, what the record holds while a draft changed it, and — where it flips — what a click sets. */
    stripFlip: (p: { name: string; was: string | undefined; next: string | undefined }) => string;
    /** A toggle's or a boolean's keys. */
    stripFlipKeys: () => string;
    /** A boolean's state in words, where a toggle says its own. */
    booleanWord: (p: { on: boolean }) => string;
    /** The strip's label over a title (SP3): the Record's word for a row, and its key. */
    stripTitle: (p: { noun: string; id: string }) => string;
    /** The strip over a title (SP3): the title, a word of the row's, and where its details are. */
    stripTitleText: (p: { title: string; detail: string | undefined; inspector: boolean }) => string;
    /** The strip over an age (SP4): what it counts, and its threshold — or, stale, for how long. */
    stripAge: (p: { unit: AgeUnit; count: string; one: boolean; stale: boolean; threshold: string | undefined }) => string;
    /** The strip over an audit while the row's drafts change its fields (SP5). */
    stripPending: (p: { count: string }) => string;
    /** The strip over a new row's empty field a person must fill (SP6): what Apply waits for, and how the field is set. */
    stripRequired: (p: { noun: string; how: { cycle: string } | "click" | "inspector" | undefined }) => string;
    /** A new row's field's keys (SP6). */
    stripRemoveRow: () => string;
    /** The inspector's chip on a row whose drafts change its fields (IN2): how many. */
    detailsPending: (p: { count: string }) => string;
    /** The inspector's counts with no row selected (IN8): the rows shown, the drafts pending, the rows stale. */
    detailsStat: (p: { stat: "shown" | "pending" | "stale" }) => string;
    /** The inspector with no row selected (IN8): where a row's fields show. */
    detailsHint: () => string;
    /**
     * The inspector's step to the row before or after the one it shows (a hand test, 8 Dec 2026), its name and its hover:
     * the row named as the eyebrow names it, whatever the Record calls its rows (the designer's Details steps card).
     */
    detailsStep: (p: { by: "previous" | "next" }) => string;
    /** The inspector's section of the fields of a column group with no label (IN4). */
    otherGroup: () => string;
    /** An empty field a new row needs, as its Details' issues and the Issues tab say it (IN3, IN9). */
    fieldRequired: () => string;
    /** A new row with no title yet, as the Issues tab and the banners name it (IN9): `New person`. */
    newRow: (p: { noun: string }) => string;
    /** The status line once Duplicate has drafted a copy of a row (IN7): the row copied, by its name. */
    duplicated: (p: { name: string }) => string;
    /** The day picker's name, and its popover's head (east-workspace#1844): the day itself follows it in the trigger's name. */
    dayChoose: () => string;
    /** What the day picker's pending dot says after the trigger's name, while drafts stand at days not shown. */
    dayPending: () => string;
    /** The Days panel's legend, beside the mark under each day that holds drafts. */
    dayLegendDrafts: () => string;
    /** The footer's line while drafts stand at one day not shown: how many rows hold them, and the day — the count strong. */
    dayUnsaved: (p: { count: string; day: string }) => RecordLineText;
    /** Its short form: the day as a month and a day. */
    dayUnsavedShort: (p: { count: string; day: string }) => RecordLineText;
    /** The footer's line while drafts stand at several days not shown: how many rows hold them, and at how many days. */
    dayUnsavedDays: (p: { count: string; days: string }) => RecordLineText;
    /** Its short form, as the one day's drops what it does not need: how many rows, and at how many days. */
    dayUnsavedDaysShort: (p: { count: string; days: string }) => RecordLineText;
    /** The footer line's link, which shows the day the drafts stand at — the earliest of several — as a month and a day. */
    dayGoTo: (p: { day: string }) => string;
    /** Its short form, after the short line that names the day. */
    dayGoToShort: () => string;
    /** The Columns pane's name (east-workspace#1844, A6): its tab's, its rail's and a phone's strip's. */
    columnsTab: () => string;
    /** Its search box's words, its placeholder and its name. */
    columnsSearch: () => string;
    /** How many columns show of the Record's, while any is hidden: the tab's count, and a phone's strip's detail always. */
    columnsShown: (p: { shown: string; total: string }) => string;
    /** The collapsed pane's line under its label, while any column is hidden. */
    columnsRailDetail: (p: { shown: string; total: string }) => string;
    /** A group's count: how many of its columns show. */
    columnsGroupCount: (p: { shown: string; total: string }) => string;
    /** A group's count while none of its columns shows. */
    columnsGroupHidden: (p: { total: string }) => string;
    /** A group's count while a search is on: how many of its columns match. */
    columnsGroupMatches: (p: { matches: string; total: string }) => string;
    /** The rail's chip while columns are hidden: how many. */
    columnsHiddenChip: (p: { count: string }) => string;
    /** What the hidden columns hold that Save waits on, after the chip's words and on their rows: conflicts still to choose. */
    columnsHiddenConflicts: (p: { n: number; count: string }) => string;
    /** …and issues. */
    columnsHiddenIssues: (p: { n: number; count: string }) => string;
    /** The pane's foot while columns are hidden: how many. */
    columnsFoot: (p: { count: string }) => string;
    /** The foot's action, which shows every hidden column. */
    columnsShowAll: () => string;
    /** What the chip's × and the foot's action do. */
    columnsShowAllTip: () => string;
    /** A search that matches no column: what it matched, as typed. */
    columnsNoMatch: (p: { query: string }) => string;
    /** A column's or a group's eye, by its label. */
    columnsEye: (p: { label: string }) => string;
    /**
     * The rail's chip's name: how many columns are hidden, what they hold that Save waits on — the chip's flag, in its
     * words — and what a press does.
     */
    columnsHiddenChipName: (p: { n: number; count: string; flag: string | undefined }) => string;
    /** The collapsed pane's mark while hidden columns hold conflicts still to choose, else issues: how many, and where. */
    columnsHiddenMark: (p: { n: number; count: string; conflict: boolean }) => string;
    /** The title's eye in a phone's view: it stays, the column a phone pins. */
    columnsPinStays: (p: { label: string }) => string;
    /** A group's count while it is folded (east-workspace#1844, A7): how many columns its stand-in stands for. */
    columnsGroupFolded: (p: { total: string }) => string;
    /** A folded group's stand-in's cell: how many of the row's cells behind it hold a value. */
    foldCount: (p: { filled: string; total: string }) => string;
    /** The stand-in's header's name and hover: its group, how many columns are folded, and what a press does. */
    foldHeader: (p: { group: string; n: number; total: string }) => string;
    /** A group's label in the grid, and its Fold button in the Columns pane: what a press does. */
    foldToggle: (p: { group: string; folded: boolean }) => string;
    /** What a stand-in is, where a column's kind is said — a phone's list of columns: how many columns it stands for. */
    foldKind: (p: { n: number; total: string }) => string;
    /** The strip's label over a stand-in's cell: its group, and the cell's count. */
    foldStripLabel: (p: { group: string; filled: string; total: string }) => string;
    /** The strip over a stand-in's cell: the row, and the columns folded. */
    foldStripText: (p: { row: string; columns: readonly string[] }) => string;
    /** A stand-in's keys: what ⏎ does. */
    foldStripKeys: () => string;
    /** A stand-in's cell's hover: its group, then what the cells behind it hold that a cell would wear — else its count. */
    foldTitle: (p: { group: string; count: string; holds: readonly string[] }) => string;
    /** …how many of them hold an unsaved change. */
    foldUnsaved: (p: { count: string }) => string;
    /** …the columns whose numbers are outside their bounds, by header. */
    foldOutside: (p: { headers: readonly string[] }) => string;
    /** …a new row's columns still to fill, by header. */
    foldRequired: (p: { headers: readonly string[] }) => string;
    /** …how many conflicts are still to choose. */
    foldConflicts: (p: { n: number; count: string }) => string;
    /** A column's Hold in the Columns pane, while the column is held at neither end (east-workspace#1915, B1-9): by its header. */
    holdColumn: (p: { name: string }) => string;
    /** Its Hold while the column is held: its header, and the end it is held at. */
    heldColumn: (p: { name: string; side: "start" | "end" }) => string;
    /** Its Hold while the hold waits, the frame too narrow for it (B1-25). */
    heldWaiting: (p: { name: string; side: "start" | "end" }) => string;
    /** The word beside a hold that waits. */
    holdWaits: () => string;
    /** The pane's foot while holds wait: how many. */
    holdsWait: (p: { n: number; count: string }) => string;
    /** The collapsed pane's line under its label while holds wait, and the foot's short form after what it says is hidden. */
    holdsWaitRail: (p: { n: number; count: string }) => string;
    /** What the pane says of its columns, then of its holds that wait, on one line: its foot's, and its rail's detail. */
    columnsAndHolds: (p: { columns: string; holds: string }) => string;
    /** Hold's menu (B1-17): holds the column at the left. */
    holdAtLeft: () => string;
    /** …at the right. */
    holdAtRight: () => string;
    /** …and lets it go. */
    holdLetGo: () => string;
    /** The status line while a range of cells stands (B1-8): its rows by its columns. */
    rangeSelected: (p: { rows: string; cols: string }) => string;
    /** …and while columns of it lie under the held ones: those columns by header, or how many past three. */
    rangeUnder: (p: { rows: string; cols: string; columns: readonly string[]; count: string }) => string;
    /** The strip's label with the ring on a button cell (east-workspace#1915, B4-6): the control's label, then the row's name — `Open · Press 2`. */
    buttonStripLabel: (p: { label: string; name: string }) => string;
    /** A button cell's keys in the strip, after the Enter key (B4-6): what ⏎ does there. */
    buttonStripKeys: () => string;
    /** An icon alone's accessible name (B4-5): the control's label, then the row's name — `Open Press 2`. */
    buttonName: (p: { label: string; name: string }) => string;
}

/** The Record's words in English. */
export const recordMessages: RecordMessages = {
    tickAll: ({ all }) => (all ? "Deselect all" : "Select all shown"),
    tickRow: ({ name, ticked }) => `${ticked ? "Deselect" : "Select"} ${name}`,
    required: ({ header }) => `${header} · required`,
    emptyTitle: ({ nouns, query }) => `No ${nouns} match the ${query ? "search" : "filters"}`,
    emptyClear: ({ query }) => `Clear the ${query ? "search" : "filters"} →`,
    titleTitle: ({ title, id }) => `${title} · ${id}`,
    unassigned: () => "Unassigned",
    absent: () => "—",
    marked: ({ text, words, lock }) => [text ?? "", lock ? (words === "" ? "locked" : `locked: ${words}`) : words].filter((part) => part !== "").join(" · "),
    stateTitle: ({ header, state, was }) => (was === undefined ? `${header} · ${state}` : `${header} · ${state} · was ${was}`),
    stale: () => "Stale",
    ageTitle: ({ count, one, unit, stale, threshold }) => {
        const age = `${count} ${UNITS[unit][one ? 0 : 1]}`;
        return !stale ? age : threshold === undefined ? `Stale · ${age}` : `Stale · ${age} · threshold ${threshold}`;
    },
    // The parts a row holds, the empty ones left out.
    auditMeta: ({ verb, by }) => [verb, by].filter((part) => part !== "").join(" · "),
    auditTitle: ({ when, verb, by }) => [when, verb, by].filter((part) => part !== "").join(" · "),
    pending: () => "Pending",
    pendingMeta: ({ count, one, blame }) => (blame ? `${count} ${one ? "change" : "changes"}` : count),
    pendingTitle: ({ count }) => `${count} pending`,
    sparklineTitle: ({ last, min, max }) => `last ${last} · ${min} to ${max}`,
    meterTitle: ({ value, max, percent }) => `${value} of ${max} · ${percent}`,
    meterNoShare: ({ value, max, why }) => `${max === undefined ? value : `${value} of ${max}`} · no share: ${NO_SHARE[why]}`,
    rowNoun: () => ({ singular: "row", plural: "rows" }),
    add: () => "Add",
    addTip: ({ noun }) => `Add ${withArticle(noun)}`,
    delete: () => "Delete",
    deleteTip: ({ n, count }) => (n === 0 ? "Tick rows to delete them" : `Delete ${count} selected`),
    added: ({ noun }) => `Added ${withArticle(noun)}`,
    cantAdd: ({ noun, label }) => `Can't add ${withArticle(noun)} — the app gives no ${label}`,
    renumbered: ({ from, to, n, count, noun, nouns }) => (n === 1 ? `${from} was taken by another save — the new ${noun} is ${to}`
        : `${count} new ${nouns} renumbered — their keys were taken by another save`),
    deleted: (p) => `Deleted ${counted(p)} · Apply writes it, Undo restores`,
    restored: (p) => `Restored ${counted(p)}`,
    undid: () => "Undid one change",
    redid: () => "Redid one change",
    discarded: ({ n, count }) => `Discarded ${changesOf(n, count)}`,
    // `Applied 3 changes to 2 people · added 1 · deleted 1`: what leads, then the rest, each part only where there is one.
    applied: ({ tally, count, noun, nouns }) => {
        const parts: string[] = [];
        if (tally.changes > 0) parts.push(`${changesOf(tally.changes, count(tally.changes))} to ${counted({ n: tally.changed, count: count(tally.changed), noun, nouns })}`);
        if (tally.added > 0) parts.push(parts.length === 0 ? `${count(tally.added)} new ${tally.added === 1 ? noun : nouns}` : `added ${count(tally.added)}`);
        if (tally.deleted > 0) {
            parts.push(parts.length === 0 ? `the deletion of ${counted({ n: tally.deleted, count: count(tally.deleted), noun, nouns })}` : `deleted ${count(tally.deleted)}`);
        }
        return parts.length === 0 ? "Applied" : `Applied ${parts.join(" · ")}`;
    },
    issues: ({ n, count, refused }) => (refused ? `${count} ${n === 1 ? "issue holds" : "issues hold"} Apply` : `${count} required ${n === 1 ? "field" : "fields"} empty`),
    selected: ({ count, of }) => `${count} selected of ${of}`,
    selectedCant: ({ count, of, cant }) => `${count} selected of ${of} · ${cant} can't act`,
    selectedNothing: ({ count, of, noun }) => `${count} selected of ${of} · nothing is offered to every ticked ${noun}`,
    casesGroup: ({ column, nouns }) => `${column} · ticked ${nouns}`,
    // `2 can't act · Press 4: read only · Press 8: waiting on ink`, the count strong.
    cantAct: ({ cant, rows }) => [{ strong: `${cant} can't act` }, ...rows.map((row) => ` · ${row.name}: ${row.why}`)],
    cantActShort: ({ cant }) => [{ strong: `${cant} can't act` }],
    untickThese: ({ n, cant }) => (n === 1 ? "Untick it" : `Untick these ${cant}`),
    severalRows: ({ count, nouns }) => `${count} ${nouns}`,
    shownOf: ({ shown, total, n, noun, nouns }) => [{ strong: shown }, ` of ${total} ${n === 1 ? noun : nouns}`],
    staleNote: ({ count, threshold, unit, one }) => `${count} stale · no update in ${threshold} ${UNITS[unit][one ? 0 : 1]}`,
    stripRest: ({ steps, inspector }) => (steps && inspector ? "Click a value to step it · select a row to open it in the inspector"
        : steps ? "Click a value to step it" : inspector ? "Select a row to open it in the inspector" : ""),
    stripState: ({ header, state }) => `${header} · ${state}`,
    // The parts the cell has, in order: `A. Morgan · Supervised · was 0 · click → 2 · ⇧-click → 0`.
    stripCycle: ({ name, meta, was, next, previous }) => [name, meta, was === undefined ? "" : `was ${was}`, next === undefined ? "" : `click → ${next}`,
        previous === undefined ? "" : `⇧-click → ${previous}`].filter((part) => part !== "").join(" · "),
    stripCycleKeys: ({ set, first }) => ["space next", set === undefined ? "" : `${set} set`, first === undefined ? "⌫ clears" : `⌫ ${first}`].filter((part) => part !== "").join(" · "),
    stripFlip: ({ name, was, next }) => [name, was === undefined ? "" : `was ${was}`, next === undefined ? "" : `click → ${next}`].filter((part) => part !== "").join(" · "),
    stripFlipKeys: () => "space flips",
    booleanWord: ({ on }) => (on ? "yes" : "no"),
    stripTitle: ({ noun, id }) => `${noun} · ${id}`,
    stripTitleText: ({ title, detail, inspector }) => [title, detail ?? "", inspector ? "details in the inspector" : ""].filter((part) => part !== "").join(" · "),
    stripAge: ({ unit, count, one, stale, threshold }) => {
        const counted = UNITS[unit];
        if (stale) return threshold === undefined ? `Stale · no change for ${count} ${counted[one ? 0 : 1]}` : `Stale · no change for ${count} ${counted[one ? 0 : 1]} · threshold ${threshold}`;
        const since = `${counted[1].charAt(0).toUpperCase()}${counted[1].slice(1)} since the last change`;
        return threshold === undefined ? since : `${since} · stale from ${threshold}`;
    },
    stripPending: ({ count }) => `${count} pending · applies with the history bar`,
    stripRequired: ({ noun, how }) => {
        const waits = `Required · Apply waits for every field of a new ${noun}`;
        return how === undefined ? waits : how === "click" ? `${waits} · click sets it` : how === "inspector" ? `${waits} · set it in the inspector` : `${waits} · click sets ${how.cycle}`;
    },
    stripRemoveRow: () => "⌘Z removes the row",
    detailsPending: ({ count }) => `${count} pending`,
    detailsStat: ({ stat }) => (stat === "shown" ? "Shown" : stat === "pending" ? "Pending" : "Stale"),
    detailsHint: () => "Select a row to see its fields here.",
    detailsStep: ({ by }) => (by === "previous" ? "Row before" : "Row after"),
    otherGroup: () => "Other",
    fieldRequired: () => "Required",
    newRow: ({ noun }) => `New ${noun}`,
    duplicated: ({ name }) => `Duplicated ${name}`,
    dayChoose: () => "Choose date",
    dayPending: () => "Unsaved changes at days not shown",
    dayLegendDrafts: () => "unsaved changes",
    dayUnsaved: ({ count, day }) => [{ strong: `${count} unsaved` }, ` at ${day}, not shown`],
    dayUnsavedShort: ({ count, day }) => [{ strong: `${count} unsaved` }, ` at ${day}`],
    dayUnsavedDays: ({ count, days }) => [{ strong: `${count} unsaved` }, ` at ${days} days not shown`],
    dayUnsavedDaysShort: ({ count, days }) => [{ strong: `${count} unsaved` }, ` at ${days} days`],
    dayGoTo: ({ day }) => `Go to ${day}`,
    dayGoToShort: () => "Go to",
    columnsTab: () => "Columns",
    columnsSearch: () => "Search columns",
    columnsShown: ({ shown, total }) => `${shown} of ${total}`,
    columnsRailDetail: ({ shown, total }) => `${shown} of ${total} shown`,
    columnsGroupCount: ({ shown, total }) => `${shown} of ${total}`,
    columnsGroupHidden: ({ total }) => `hidden · ${total}`,
    columnsGroupMatches: ({ matches, total }) => `${matches} match of ${total}`,
    columnsHiddenChip: ({ count }) => `${count} hidden`,
    columnsHiddenConflicts: ({ n, count }) => `${count} ${n === 1 ? "conflict" : "conflicts"}`,
    columnsHiddenIssues: ({ n, count }) => `${count} ${n === 1 ? "issue" : "issues"}`,
    columnsFoot: ({ count }) => `${count} hidden`,
    columnsShowAll: () => "Show all",
    columnsShowAllTip: () => "Show all columns",
    columnsNoMatch: ({ query }) => `No columns match "${query}"`,
    columnsEye: ({ label }) => `Show ${label}`,
    columnsHiddenChipName: ({ n, count, flag }) => `${count} ${n === 1 ? "column" : "columns"} hidden${flag === undefined ? "" : `, ${flag}`}, open the Columns pane`,
    columnsHiddenMark: ({ n, count, conflict }) => `${count} ${conflict ? (n === 1 ? "conflict" : "conflicts") : n === 1 ? "issue" : "issues"} in ${n === 1 ? "a hidden column" : "hidden columns"}`,
    columnsPinStays: ({ label }) => `${label} stays: the column a phone pins`,
    columnsGroupFolded: ({ total }) => `folded · ${total}`,
    foldCount: ({ filled, total }) => `${filled} of ${total}`,
    foldHeader: ({ group, n, total }) => `${group} · ${total} ${n === 1 ? "column" : "columns"} folded — unfold`,
    foldToggle: ({ group, folded }) => `${folded ? "Unfold" : "Fold"} ${group}`,
    foldKind: ({ n, total }) => `${total} ${n === 1 ? "column" : "columns"} folded`,
    foldStripLabel: ({ group, filled, total }) => `${group} · ${filled} of ${total}`,
    foldStripText: ({ row, columns }) => `${row} · folded: ${columns.join(", ")}`,
    foldStripKeys: () => "⏎ unfold",
    foldTitle: ({ group, count, holds }) => [group, ...(holds.length === 0 ? [count] : holds)].join(" · "),
    foldUnsaved: ({ count }) => `${count} unsaved`,
    foldOutside: ({ headers }) => (headers.length === 1 ? `${headers[0]} is outside its bounds` : `${headers.join(", ")} are outside their bounds`),
    foldRequired: ({ headers }) => (headers.length === 1 ? `${headers[0]} is required` : `${headers.join(", ")} are required`),
    foldConflicts: ({ n, count }) => `${count} ${n === 1 ? "conflict" : "conflicts"}`,
    holdColumn: ({ name }) => `Hold ${name}`,
    heldColumn: ({ name, side }) => `${name} · held at the ${endOf(side)}`,
    heldWaiting: ({ name, side }) => `${name} · held at the ${endOf(side)} · waiting for a wider frame`,
    holdWaits: () => "waits",
    holdsWait: ({ n, count }) => `${holdsWaiting(n, count)} for a wider frame`,
    holdsWaitRail: ({ n, count }) => holdsWaiting(n, count),
    columnsAndHolds: ({ columns, holds }) => `${columns} · ${holds}`,
    holdAtLeft: () => "Hold at the left",
    holdAtRight: () => "Hold at the right",
    holdLetGo: () => "Let go",
    rangeSelected: ({ rows, cols }) => `${rows} × ${cols} selected`,
    // `3 × 6 selected · Hall, Crew lead and Status are under the held columns`, and past three `… · 6 columns are under the held columns`.
    rangeUnder: ({ rows, cols, columns, count }) =>
        `${rows} × ${cols} selected · ${columns.length <= 3 ? listed(columns) : `${count} columns`} ${columns.length === 1 ? "is" : "are"} under the held columns`,
    buttonStripLabel: ({ label, name }) => `${label} · ${name}`,
    buttonStripKeys: () => "presses it",
    buttonName: ({ label, name }) => `${label} ${name}`,
};
