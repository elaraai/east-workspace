/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The editing session's own words (#879) — the history bar's, and the
 * renderer's own draft issues'. Every editable collection's message table
 * carries them (the Sheet's `SheetMessages` extends {@link EditingMessages}),
 * so a host translates the history bar where it translates the collection, and
 * the bar speaks whatever words its collection hands it.
 *
 * Two kinds of text leave the renderer in canonical English, whatever the
 * viewer reads — the draft issues the patch events carry to the host, and the
 * session's own error — and are read back where they show
 * ({@link sessionErrorText}, the collection's issue text).
 *
 * @packageDocumentation
 */

import type { Formatters } from "../format/index.js";
import type { NotSaved, NotSavedWhy } from "./session.js";

/** A name as a person reads it: `maxWeeklyHours` and `max_weekly_hours` read `Max weekly hours`. */
export function sentenceOf(name: string): string {
    const words = name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim().toLowerCase();
    return words.length === 0 ? name : words[0]!.toUpperCase() + words.slice(1);
}

/** The history bar's states that say something. */
export type EditHistoryWord = "stale" | "carrying" | "applying" | "unknown" | "reconciling" | "rejected" | "notSaved" | "conflict";

/**
 * The editing session's message table — the history bar and the draft
 * issues.
 *
 * @remarks
 * `count` is a number already formatted for the locale; `n` is the raw number
 * beside it, for plural rules.
 */
export interface EditingMessages {
    /** The bar's status line. */
    historyStatus: (p: { status: EditHistoryWord }) => string;
    /** The issues button — `2 issues`. */
    issues: (p: { n: number; count: string }) => string;
    /** Its tooltip. */
    issuesTip: (p: { n: number; count: string }) => string;
    /** The issues button's words for the entries beside the issues that hold no Save (#1585) — `1 warning`. */
    warnings: (p: { n: number; count: string }) => string;
    /** Its tooltip with warnings alone: how many, that Save still works, and the first's words, which a press goes to. */
    warningsTip: (p: { n: number; count: string; first: string }) => string;
    /** The issues button with both — `2 issues · 1 warning`. */
    issuesAndWarnings: (p: { issues: string; warnings: string }) => string;
    /** Its tooltip: a press goes to the first issue. */
    issuesAndWarningsTip: (p: { issues: string; warnings: string }) => string;
    /** Undo. */
    undo: () => string;
    /** Undo's tooltip. */
    undoTip: () => string;
    /** Redo. */
    redo: () => string;
    /** Redo's tooltip. */
    redoTip: () => string;
    /** Discard. */
    discard: () => string;
    /** Discard's tooltip. */
    discardTip: () => string;
    /** A phone's history row, before its buttons: the drafts' count — `3 changes`, or `No changes`. */
    historyChanges: (p: { n: number; count: string }) => string;
    /** Discard's question on a phone, its head: what it cannot do. */
    discardAskHead: () => string;
    /** Its title — `Discard 3 draft changes?`. */
    discardAskTitle: (p: { n: number; count: string }) => string;
    /** What it does. */
    discardAskBody: () => string;
    /** Keep the drafts. */
    discardAskCancel: () => string;
    /** Clear them. */
    discardAskConfirm: () => string;
    /** Ask the source again for the confirmed revision. */
    retryRefresh: () => string;
    /** Send the same request again. */
    retryRequest: () => string;
    /** Save: what sends the drafts as one checked batch — the session's `apply`. */
    apply: () => string;
    /** A source that saved a batch without its committed revision. */
    applyNoRevision: () => string;
    /** The session's draft refused while a Save of its own is on its way or unanswered (#1620): asked again once it is answered. */
    draftWhileSaving: () => string;
    /** Save's tooltip while conflicts wait to be chosen — `Choose 2 conflicts to save`. */
    applySettleFirst: (p: { n: number; count: string }) => string;
    /** Save's tooltip while an optimiser's result waits for a person's Save, the automatic Save on. */
    applyHeld: () => string;
    /** Save's tooltip while what Undo or Redo left waits for a person's Save, the automatic Save on. */
    applyStepped: () => string;
    /** The automatic Save's switch, by its one word — `Autosave`: on, changes are saved by themselves; off, on a press alone. */
    autosave: () => string;
    /**
     * The control beside Save that opens the choice, by name — `Automatic saving`. Its words hold no `Save`: beside
     * Save, a second button named with it would answer whoever asks the page for Save by a part of its name, as a
     * script or a voice does.
     */
    autosaveButton: () => string;
    /** The control's tooltip, saying how the choice stands — `Autosave is on`. */
    autosaveTip: (p: { on: boolean }) => string;
    /** Why changes wait while it is on: an optimiser's result is among them, which only a person's Save sends. */
    autosaveHeld: () => string;
    /** A phone's More, by name: the square that holds Discard and the automatic Save's switch where its row is short of them. */
    more: () => string;
    /** Its tooltip, saying how the automatic Save stands — `More · Autosave is on`. */
    moreTip: (p: { on: boolean }) => string;
    /** The conflicts button — `2 conflicts`. */
    conflicts: (p: { n: number; count: string }) => string;
    /** Its tooltip. */
    conflictsTip: (p: { n: number; count: string }) => string;
    /** The conflicts popover's head — `Conflicts · 2`. */
    conflictsHead: (p: { n: number; count: string }) => string;
    /** The popover's head before its count — and while the newest data is read, alone. */
    conflictsTitle: () => string;
    /** The button's Tooltip while a run of the optimiser is out. */
    conflictsLockedTip: (p: { n: number; count: string }) => string;
    /** Opens a long value in place. */
    conflictShowAll: () => string;
    /** Folds it again. */
    conflictShowLess: () => string;
    /** Its first words: what happened, what to do, and that these changes wait for it — another record's still save. */
    conflictsIntro: () => string;
    /** Every conflict chosen — `All 2 conflicts chosen. Save is on.` */
    conflictsSettled: (p: { n: number; count: string }) => string;
    /** Every conflict chosen, and nothing left to save: each choice took the newer value. */
    conflictsSettledNothing: (p: { n: number; count: string }) => string;
    /** Said as conflicts appear, to a screen reader: how many, and that they are not saved until chosen. */
    conflictsAppeared: (p: { n: number; count: string }) => string;
    /** Keep every one's draft value. */
    conflictsKeepAll: () => string;
    /** Take every one's newer value. */
    conflictsTakeAll: () => string;
    /** The draft's side. */
    conflictYours: () => string;
    /** The newer side. */
    conflictTheirs: () => string;
    /** What both began from — `was 442`. */
    conflictWas: (p: { value: string }) => string;
    /** Where the data names no one who changed it. */
    conflictChangedSince: () => string;
    /** What stands where its person changed the value by hand since they chose — `Changed by hand: 15:00 – 23:30`. */
    conflictByHand: (p: { value: string }) => string;
    /** Why a choice made cannot be made again: what it asks about is gone, changed by hand since, and Undo alone takes that back. */
    conflictFixed: () => string;
    /** How many were changed by hand since they were chosen, which a choice for every one leaves — `1 changed by hand, left as it is.` */
    conflictsByHand: (p: { n: number; count: string }) => string;
    /** Go to the entry. */
    conflictGoTo: () => string;
    /** A range card's label: an item's start and end, read as one. */
    conflictDates: () => string;
    /** A conflict, as the issue a collection goes to. */
    issueConflict: () => string;
    /** The banner while a reload would lose the drafts: the tab's storage refused them, and why. */
    bannerUnkept: (p: { reason: "unavailable" | "full" | "unreadable" | "unwritable" }) => string;
    /** The banner over drafts a reload kept that could not be restored, and why. */
    bannerLost: (p: { reason: "schema" | "unreadable" }) => string;
    /** The banner while conflicts wait — `2 of your changes conflict with newer changes`. */
    bannerConflicts: (p: { n: number; count: string }) => string;
    /** A session banner's word, before its message: what it is, in mono capitals. */
    bannerWord: (p: { kind: "conflict" | "rejected" | "notSaved" | "unconfirmed" | "stale" | "unkept" }) => string;
    /** The banner's action: open the conflicts. */
    conflictsChoose: () => string;
    /** Why the choices are off while an optimiser run is out. */
    conflictsLocked: () => string;
    /** A conflict settled for the draft's value — `kept yours: 500`. */
    conflictKept: (p: { value: string }) => string;
    /** A conflict settled for the newer value — `used theirs: 450`. */
    conflictTaken: (p: { value: string }) => string;
    /** An entry removed. */
    conflictRemoved: () => string;
    /** A value cleared. */
    conflictCleared: () => string;
    /** Empty text. */
    conflictEmpty: () => string;
    /** Nothing. */
    conflictNone: () => string;
    /** A flag set. */
    conflictYes: () => string;
    /** A flag not set. */
    conflictNo: () => string;
    /**
     * A field of an entry, as a conflict's card names it — the collection's
     * own name for it, as its side panel shows it (`Column span`); by default
     * the field's name as a sentence (`maxWeeklyHours` reads `Max weekly hours`).
     */
    conflictField: (p: { field: string }) => string;
    /** A list's item, counting from one — `Item 3`. */
    conflictItem: (p: { n: number; count: string }) => string;
    /** A list's size — `12 items`. */
    conflictItems: (p: { n: number; count: string }) => string;
    /** A set's or a map's size — `12 entries`. */
    conflictEntries: (p: { n: number; count: string }) => string;
    /** A series of numbers' size — `48 numbers`. */
    conflictNumbers: (p: { n: number; count: string }) => string;
    /** A grid's size — `12 × 4 grid`. */
    conflictGrid: (p: { rows: string; cols: string }) => string;
    /** How many more a list holds than a card reads — `… and 2 more`. */
    conflictMore: (p: { count: string }) => string;
    /** A tree. */
    conflictTree: () => string;
    /** A file — `File · 2,400 bytes`. */
    conflictFile: (p: { size: string }) => string;
    /** A field whose text could not be read. */
    issueInvalid: (p: { value: string }) => string;
    /** A draft field with no value. */
    issueRequired: () => string;
    /** An entry a Save's conflict names, which the session read changed, where its source gave no words for it (#1199). */
    issueChanged: () => string;
    /** A Save's conflict where the session read no entry changed, and its source said nothing of itself (#1199). */
    issueSourceChanged: () => string;
    /** The banner over a Save the source found conflicts in — `Not saved — 2 conflicts with newer changes`. */
    bannerConflict: (p: { n: number; count: string }) => string;
    /** The banner over a Save the source refused. */
    bannerRejected: () => string;
    /** The banner over a Save that is not in, where nobody refused what it changes: why. `press`: no automatic Save sends it again, so its person presses Save. */
    bannerNotSaved: (p: { why: NotSaved; press: boolean }) => string;
    /** The banner over a Save of which it isn't known whether it is in. */
    bannerUnknown: () => string;
    /** The banner over a Save that has had no answer for ten seconds, and is still asked about: no Retry, which the page does by itself. */
    bannerNoAnswer: () => string;
    /** The banner over a Save whose result could not be read back. */
    bannerConfirmFailed: () => string;
    /** The banner over drafts the source moved under, where they are not carried over to it. */
    bannerStale: () => string;
    /** One of a Save's issues in its banner — `J-0002: Changed since this edit began`; `where` is empty for the source as a whole. */
    bannerIssue: (p: { where: string; message: string }) => string;
    /** The issues a banner leaves out — `and 4 more`. */
    bannerMore: (p: { n: number; count: string }) => string;
    /** A banner's title naming the source it reports on, where a history holds several (#1194) — `Print job: Not saved — 1 conflict with newer changes`. */
    bannerSource: (p: { source: string; title: string }) => string;
}

const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);

/** Why a Save is not in that nobody refused, in English: what a banner, and a button's own message, begin with. Nothing where that isn't known. */
export const NOT_SAVED: { readonly [W in NotSavedWhy]: string } = {
    no_connection: "No connection.",
    no_reason: "",
    others_first: "Others saved first at every try.",
    page_left: "The page was left before this was sent.",
    server_failed: "The server could not save this.",
    signed_out: "You are signed out.",
};

/**
 * Words that a source or a program gave, as a sentence that others follow: closed with one full stop.
 *
 * @param words - The words
 * @returns The sentence
 */
export const sentenceWith = (words: string): string => `${words.trim().replace(/\.$/, "")}.`;

/** A write that has had no answer for ten seconds, and is still asked about, in English: what every surface that waits for one says. */
export const NO_ANSWER = "No answer yet. Keep this page open.";

/** The English table — the default every collection's table spreads. */
export const editingMessages: EditingMessages = {
    historyStatus: ({ status }) => {
        switch (status) {
            case "stale": return "Changed elsewhere — discard your changes to go on";
            case "carrying": return "Checking your changes against the newest data";
            case "applying": return "Saving…";
            case "unknown": return "Not known";
            case "reconciling": return "Saved — reading it back…";
            case "rejected": return "Not saved — see why below, change it, then save again";
            case "notSaved": return "Not saved";
            case "conflict": return "Conflicts — choose which changes to keep";
        }
    },
    issues: ({ n, count }) => `${count} ${plural(n, "issue", "issues")}`,
    issuesTip: ({ n, count }) => `${count} ${plural(n, "issue", "issues")} · Go to first issue`,
    warnings: ({ n, count }) => `${count} ${plural(n, "warning", "warnings")}`,
    warningsTip: ({ n, count, first }) => `${count} ${plural(n, "warning", "warnings")} · Save still works · Go to ${first}`,
    issuesAndWarnings: ({ issues, warnings }) => `${issues} · ${warnings}`,
    issuesAndWarningsTip: ({ issues, warnings }) => `${issues} · ${warnings} · Go to first issue`,
    undo: () => "Undo",
    undoTip: () => "Undo · Ctrl+Z / ⌘Z",
    redo: () => "Redo",
    redoTip: () => "Redo · Ctrl+Shift+Z / ⌘⇧Z",
    discard: () => "Discard",
    discardTip: () => "Discard changes",
    historyChanges: ({ n, count }) => (n === 0 ? "No changes" : `${count} ${plural(n, "change", "changes")}`),
    discardAskHead: () => "Can't be undone",
    discardAskTitle: ({ n, count }) => `Discard ${count} draft ${plural(n, "change", "changes")}?`,
    discardAskBody: () => "The drafts and their history go. Everything stays as it was when this session started.",
    discardAskCancel: () => "Cancel",
    discardAskConfirm: () => "Discard changes",
    retryRefresh: () => "Retry refresh",
    retryRequest: () => "Retry request",
    apply: () => "Save",
    applyNoRevision: () => "Saved, but it could not be confirmed — reload to see the newest",
    draftWhileSaving: () => "Your changes are still being saved — try again once they are",
    applySettleFirst: ({ n, count }) => `Choose ${count} ${plural(n, "conflict", "conflicts")} to save`,
    applyHeld: () => "Save · Elara's changes wait for you",
    applyStepped: () => "Save · Undo and Redo are not saved automatically",
    autosave: () => "Autosave",
    autosaveButton: () => "Automatic saving",
    autosaveTip: ({ on }) => (on ? "Autosave is on" : "Autosave is off"),
    autosaveHeld: () => "Elara's changes, and what you changed after them, are saved when you press Save.",
    more: () => "More",
    moreTip: ({ on }) => (on ? "More · Autosave is on" : "More · Autosave is off"),
    conflicts: ({ n, count }) => `${count} ${plural(n, "conflict", "conflicts")}`,
    conflictsTip: ({ n, count }) => `${count} ${plural(n, "conflict", "conflicts")} · Choose which changes to keep`,
    conflictsHead: ({ count }) => `Conflicts · ${count}`,
    conflictsTitle: () => "Conflicts",
    conflictsLockedTip: ({ n, count }) => `${count} ${plural(n, "conflict", "conflicts")} · Choices are off while the optimiser runs`,
    conflictShowAll: () => "Show all",
    conflictShowLess: () => "Show less",
    conflictsIntro: () => "Someone else changed these while you were editing. Choose which version to keep. These changes are not saved until every one is chosen.",
    conflictsSettled: ({ n, count }) => (n === 1 ? "The conflict is chosen. Save is on." : `All ${count} conflicts chosen. Save is on.`),
    conflictsSettledNothing: ({ n, count }) => (n === 1 ? "The conflict is chosen. Nothing is left to save." : `All ${count} conflicts chosen. Nothing is left to save.`),
    conflictsAppeared: ({ n, count }) => `${count} of your ${plural(n, "changes conflicts", "changes conflict")} with newer changes. ${plural(n, "It is", "They are")} not saved until you choose.`,
    conflictsKeepAll: () => "Keep all mine",
    conflictsTakeAll: () => "Use all theirs",
    conflictYours: () => "Yours",
    conflictTheirs: () => "Theirs",
    conflictWas: ({ value }) => `was ${value}`,
    conflictChangedSince: () => "Changed since you started editing",
    conflictByHand: ({ value }) => `Changed by hand: ${value}`,
    conflictFixed: () => "Changed by hand: Undo to choose again",
    conflictsByHand: ({ n, count }) => `${count} changed by hand, left as ${plural(n, "it is", "they are")}.`,
    conflictGoTo: () => "Go to",
    conflictDates: () => "Dates",
    issueConflict: () => "Someone else changed this too — choose which version to keep",
    bannerUnkept: ({ reason }) => (reason === "full" ? "A reload would lose these changes: this tab's storage is full. Save them soon."
        : reason === "unavailable" ? "A reload would lose these changes: this browser keeps nothing for this tab. Save them soon."
        : "A reload would lose these changes: they could not be kept. Save them soon."),
    bannerLost: ({ reason }) => (reason === "schema" ? "Changes from before the reload could not be restored: the data's shape has changed since."
        : "Changes from before the reload could not be restored."),
    bannerConflicts: ({ n, count }) => `${count} of your ${plural(n, "changes conflicts", "changes conflict")} with newer changes`,
    bannerWord: ({ kind }) => ({ conflict: "Conflict", rejected: "Rejected", notSaved: "Not saved", unconfirmed: "Unconfirmed", stale: "Out of date", unkept: "Not kept" })[kind],
    conflictsChoose: () => "Choose",
    conflictsLocked: () => "Choices are off while the optimiser runs",
    conflictKept: ({ value }) => `kept yours: ${value}`,
    conflictTaken: ({ value }) => `used theirs: ${value}`,
    conflictRemoved: () => "Removed",
    conflictCleared: () => "Cleared",
    conflictEmpty: () => "Empty",
    conflictNone: () => "None",
    conflictYes: () => "Yes",
    conflictNo: () => "No",
    conflictField: ({ field }) => sentenceOf(field),
    conflictItem: ({ count }) => `Item ${count}`,
    conflictItems: ({ n, count }) => `${count} ${plural(n, "item", "items")}`,
    conflictEntries: ({ n, count }) => `${count} ${plural(n, "entry", "entries")}`,
    conflictNumbers: ({ n, count }) => `${count} ${plural(n, "number", "numbers")}`,
    conflictGrid: ({ rows, cols }) => `${rows} × ${cols} grid`,
    conflictMore: ({ count }) => `… and ${count} more`,
    conflictTree: () => "Tree",
    conflictFile: ({ size }) => `File · ${size} bytes`,
    issueInvalid: ({ value }) => `Invalid input: ${value}`,
    issueRequired: () => "A value is required",
    issueChanged: () => "Changed since this edit began",
    issueSourceChanged: () => "Someone else changed this since you started editing",
    bannerConflict: ({ n, count }) => `Not saved — ${count} ${plural(n, "conflict", "conflicts")} with newer changes`,
    bannerRejected: () => "These changes weren't saved",
    bannerNotSaved: ({ why, press }) => `${why.type === "other" ? sentenceWith(why.value) : NOT_SAVED[why.type]} Your changes are still here${press ? ": press Save" : ""}.`.trim(),
    bannerUnknown: () => "Not known whether this was saved. Retry checks the record first.",
    bannerNoAnswer: () => NO_ANSWER,
    bannerConfirmFailed: () => "Saved — the result could not be read back",
    bannerStale: () => "Someone else saved this while you were editing, and your changes can't be combined with theirs. Discard them to go on.",
    bannerIssue: ({ where, message }) => (where === "" ? message : `${where}: ${message}`),
    bannerMore: ({ n, count }) => `and ${count} more ${plural(n, "issue", "issues")}`,
    bannerSource: ({ source, title }) => `${source}: ${title}`,
};

/** The words an editing surface speaks: a table carrying the editing messages, and its locale's formatters. */
export interface EditingWords extends Formatters {
    /** The message table in effect. */
    m: EditingMessages;
}

/**
 * The renderer's own draft issues, in their canonical English — the text the
 * patch events carry to the host, read back where they show.
 */
export const DRAFT_ISSUE_TEXT = {
    required: editingMessages.issueRequired(),
    invalid: (value: string): string => editingMessages.issueInvalid({ value }),
} as const;

/**
 * The editing session's own text, in its canonical English — its error, which
 * the history bar shows in the surface's words, the issues it names a
 * conflict's entries with where the source gave no words of its own (#1199),
 * and its refusal of a draft while a Save of its own is unanswered (#1620),
 * read back where they show as the draft issues are.
 */
export const SESSION_TEXT = {
    noRevision: editingMessages.applyNoRevision(),
    draftWhileSaving: editingMessages.draftWhileSaving(),
    changed: editingMessages.issueChanged(),
    sourceChanged: editingMessages.issueSourceChanged(),
    conflict: editingMessages.issueConflict(),
} as const;

/**
 * The session's error as the history bar shows it: its own, in the surface's
 * words; a host's or a source's, as written.
 *
 * @param error - The session's error
 * @param w - The words
 * @returns The text to show
 */
export function sessionErrorText(error: string, w: EditingWords): string {
    return error === SESSION_TEXT.noRevision ? w.m.applyNoRevision() : error;
}

/**
 * What a popover that asked a session, or the history over several, for a Save says where nobody refused it: that it is
 * not in, and why, or that whether it is in isn't known. Its own button sends it again, so it names no other.
 *
 * @param of - Where the session, or the history, stands
 * @param w - The words
 * @returns The text to show; `undefined` in any other state
 */
export function unsavedText(of: { readonly status: EditHistoryWord | "idle"; readonly why: NotSaved }, w: EditingWords): string | undefined {
    return of.status === "notSaved" ? w.m.bannerNotSaved({ why: of.why, press: false }) : of.status === "unknown" ? w.m.bannerUnknown() : undefined;
}
