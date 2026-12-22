/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What the Record's status line says (`Record - DX Proposal.md` FR5,
 * AD1–AD7), in the Record's word for its rows:
 *
 * - **the last gesture's words** — the Sheet's notice, worded again where the
 *   Record has words of its own: a row added, rows deleted, an Add the app
 *   gave nothing to draft from, a row refused for its key, the issues gone
 *   to; every other notice in the Sheet's words;
 * - **else what a step of the history did** — Undo, Redo, Discard and
 *   Apply, each told as it is taken ({@link stepOf}, {@link createRecordStatus}),
 *   an Apply once its batch is read back, as the history bar stops saying it
 *   reads it, and a Duplicate, which the Sheet's notice says nothing of (IN7) —
 *   until a gesture or a notice comes after it;
 * - **else how many rows are ticked**, of the rows shown — and, where the
 *   Record has an action column, how many of them can't act, or that every
 *   one of them may and no case is offered to them all (east-workspace#1915,
 *   B5-6, B5-8);
 * - **else the range of cells that stands** (east-workspace#1915, B1-8): its
 *   rows by its columns, and — while the grid holds columns at an end — the
 *   columns of it that have scrolled under them, by header while they are three
 *   or fewer, by their count past that ({@link rangeText}).
 *
 * What an Apply sends and a Discard drops is tallied before the step is taken
 * ({@link tallyDrafts}): after it the session holds none of it.
 *
 * Of the four, the line says whichever spoke last and still has words
 * ({@link useRecordStatusLine}): a notice the Sheet has cleared has none, nor a
 * step a gesture has come after, nor the ticks once none is ticked, nor a range
 * once the ring is back on one cell. A range speaks as it is drawn out, as it
 * changes and as a column of it goes under the held ones or comes out — but a
 * gesture that moves the range and has words of its own, as a paste that lands
 * its block does, is heard over the range it left. Where the
 * words are a notice's that a gesture was refused, the line says them in the
 * danger tone (east-workspace#1709): a change that did not happen is never read
 * as one that did.
 *
 * @packageDocumentation
 */

import { useState, useSyncExternalStore } from "react";
import { StringType, equalFor } from "@elaraai/east";
import type { EditIssue, HistoryAction } from "@elaraai/east-ui-components";
import { DRAFT_ISSUE_TEXT, baselineOf, changeCount } from "@elaraai/east-ui-components/internal";
import type { SheetRangeFacts } from "../sheet/parts.js";
import type { SheetNotice } from "../sheet/sheet-types.js";
import type { SheetTransactions } from "../sheet/transactions.js";
import { noticeText, withLeft, type SheetWords } from "../sheet/words.js";
import { noticeRefuses } from "../sheet/refusal.js";
import { keyRefusedText } from "../shared/schedule/words.js";
import { recordMessages as m, type RecordTally } from "./messages.js";
import type { RecordTicks } from "./ticks.js";

const stringEqual = equalFor(StringType);

/** The Record's word for its rows, one and many: `person`, `people`. */
export interface RecordNoun {
    readonly singular: string;
    readonly plural: string;
}

/** What a step of the history did (AD4–AD7), or a Duplicate the inspector drafted (IN7), as the status line says it. */
export type RecordStep =
    | { readonly id: "undid" | "redid" }
    | { readonly id: "restored"; readonly n: number }
    | { readonly id: "discarded"; readonly n: number }
    | { readonly id: "applied"; readonly tally: RecordTally }
    | { readonly id: "duplicated"; readonly name: string };

/** A step the status line was told of, and when: each told later than the one before. */
export interface RecordSaid {
    readonly step: RecordStep;
    readonly seq: number;
}

/** The steps the status line is told of, read through `useSyncExternalStore`. */
export interface RecordStatus {
    /** Hears every step told; returns the call that stops it. */
    subscribe: (listener: () => void) => () => void;
    /** The step told last, if any. */
    said: () => RecordSaid | undefined;
    /** Tells a step. */
    say: (step: RecordStep) => void;
}

/**
 * Makes a Record's status line's store, no step told.
 *
 * @returns The store
 */
export function createRecordStatus(): RecordStatus {
    let said: RecordSaid | undefined;
    const listeners = new Set<() => void>();
    return {
        subscribe: (listener) => {
            listeners.add(listener);
            return () => { listeners.delete(listener); };
        },
        said: () => said,
        say: (step) => {
            said = { step, seq: (said?.seq ?? 0) + 1 };
            for (const listener of listeners) listener();
        },
    };
}

/**
 * What the drafts send as an Apply (AD4): the fields they change on rows the
 * record holds and on how many, the rows they add, and those they delete — a
 * new row a draft dropped again none of them. A row a gesture moved under
 * another key (`rowKey`, east-workspace#1709) is the row it was, changed: counted
 * once, by the fields it changes against the row it began as — never as one
 * row added and one deleted.
 *
 * @param session - The editing session
 * @param fields - How many fields a draft changes against the one its entry began from
 * @returns The tally
 */
export function tallyDrafts(session: SheetTransactions, fields: (before: unknown, current: unknown) => number): RecordTally {
    let changes = 0;
    let changed = 0;
    let added = 0;
    let deleted = 0;
    // Each row that stands under another key than the record holds it under, by its key now, to the key it began under.
    const moved = session.moved;
    const left = new Set(moved.values());
    for (const [id, entry] of session.entries) {
        const now = entry.draft;
        // The key a moved row left: its row is counted under the key it stands under.
        if (now === undefined && left.has(id)) continue;
        const was = baselineOf(session, id)?.draft;
        if (was === undefined) {
            if (now !== undefined) added += 1;
            continue;
        }
        if (now === undefined) {
            deleted += 1;
            continue;
        }
        const n = fields(was, now);
        if (n === 0) continue;
        changes += n;
        changed += 1;
    }
    return { changes, changed, added, deleted };
}

/**
 * What a step of the history will have done, read before it is taken: Undo
 * of a deletion restores its rows; any other Undo, and any Redo, one change;
 * Discard drops every draft; Apply sends them.
 *
 * @param action - The step
 * @param session - The editing session, as it stands before the step
 * @param fields - How many fields a draft changes against the one its entry began from
 * @returns The step's words' facts; `undefined` for a step the session will not take, and a refresh
 */
export function stepOf(action: HistoryAction, session: SheetTransactions, fields: (before: unknown, current: unknown) => number): RecordStep | undefined {
    switch (action) {
        case "undo": {
            const step = session.nextUndo;
            if (!session.canUndo || step === undefined) return undefined;
            return step.origin === "remove" ? { id: "restored", n: step.entries } : { id: "undid" };
        }
        case "redo":
            return session.canRedo ? { id: "redid" } : undefined;
        case "discard": {
            if (!session.canDiscard || session.pending === 0) return undefined;
            const tally = tallyDrafts(session, fields);
            // A change of a row's place alone is a change too, and a row moved under another key one change, as the
            // history bar counts it.
            return { id: "discarded", n: Math.max(tally.changes + tally.added + tally.deleted, changeCount(session)) };
        }
        case "apply":
            return session.canApply ? { id: "applied", tally: tallyDrafts(session, fields) } : undefined;
        default:
            return undefined;
    }
}

/**
 * The status line's words for a step of the history.
 *
 * @param step - What the step did
 * @param words - The Sheet's words: the counts in the viewer's language
 * @param noun - The Record's word for its rows
 * @returns The words
 */
export function stepText(step: RecordStep, words: SheetWords, noun: RecordNoun): string {
    switch (step.id) {
        case "undid": return m.undid();
        case "redid": return m.redid();
        case "restored": return m.restored({ n: step.n, count: words.number(step.n), noun: noun.singular, nouns: noun.plural });
        case "discarded": return m.discarded({ n: step.n, count: words.number(step.n) });
        case "applied": return m.applied({ tally: step.tally, count: (n) => words.number(n), noun: noun.singular, nouns: noun.plural });
        case "duplicated": return m.duplicated({ name: step.name });
    }
}

/**
 * The status line's words for the Sheet's notice: the Record's own where it
 * has them, every other notice in the Sheet's words.
 *
 * @param notice - The notice the last gesture left
 * @param words - The Sheet's words
 * @param noun - The Record's word for its rows
 * @param issues - Every issue holding Apply: what an issue gone to counts
 * @returns The words
 */
export function recordNoticeText(notice: SheetNotice, words: SheetWords, noun: RecordNoun, issues: readonly EditIssue[]): string {
    switch (notice.id) {
        case "newRow": return m.added({ noun: noun.singular });
        case "deleted":
            // Rows a lock left are said beside those that went, and alone where none did, as the Sheet says them.
            return notice.what !== "rows" || notice.n === 0 ? noticeText(notice, words)
                : withLeft(m.deleted({ n: notice.n, count: words.number(notice.n), noun: noun.singular, nouns: noun.plural }), notice.left, words);
        case "cantAdd": return notice.what === "row" ? m.cantAdd({ noun: noun.singular, label: notice.label }) : noticeText(notice, words);
        case "renumbered": return m.renumbered({ from: notice.from, to: notice.to, n: notice.n, count: words.number(notice.n), noun: noun.singular, nouns: noun.plural });
        case "keyRefused": return notice.what === "row" ? keyRefusedText(noun.singular, notice.why) : noticeText(notice, words);
        case "issue": {
            // The issues holding Apply: a new row's empty fields alone, or the app's refusals among them (AD3).
            if (issues.length === 0) return noticeText(notice, words);
            const refused = issues.some((issue) => !stringEqual(issue.message, DRAFT_ISSUE_TEXT.required));
            return m.issues({ n: issues.length, count: words.number(issues.length), refused });
        }
        default: return noticeText(notice, words);
    }
}

/**
 * The status line's words for a range of cells that stands (B1-8): its rows by its columns, and the columns of it under
 * the held ones — by header while they are three or fewer, by their count past that.
 *
 * @param range - The range: its rows, its columns and those of them under the held columns
 * @param words - The Sheet's words: the counts in the viewer's language
 * @param header - A column's header, by its key
 * @returns The words
 */
export function rangeText(range: SheetRangeFacts, words: SheetWords, header: (key: string) => string): string {
    const rows = words.number(range.rows);
    const cols = words.number(range.columns.length);
    if (range.under.length === 0) return m.rangeSelected({ rows, cols });
    return m.rangeUnder({ rows, cols, columns: range.under.map(header), count: words.number(range.under.length) });
}

/**
 * Whether two readings of the range say the same: the grid makes its reading again as its columns are, the range as it was.
 *
 * @param a - One reading
 * @param b - Another
 * @returns Whether they hold the same rows, columns and columns under the held ones
 */
function sameRange(a: SheetRangeFacts | undefined, b: SheetRangeFacts | undefined): boolean {
    if (a === b) return true;
    if (a === undefined || b === undefined) return false;
    const same = (x: readonly string[], y: readonly string[]): boolean => x.length === y.length && x.every((key, i) => key === y[i]);
    return a.rows === b.rows && same(a.columns, b.columns) && same(a.under, b.under);
}

/** When each of the status line's voices last spoke — a count of every time any did — and what it said then. */
interface StatusOrder {
    /** How many times a voice has spoken. */
    n: number;
    /** The notice last seen, and when it came: `-1` for none. */
    notice: { of: SheetNotice | null; at: number };
    /** The step last told, when, and how many gestures had been recorded then: one more takes its words away. */
    step: { seq: number; at: number; gestures: number };
    /** The ticks as last seen, and when they last moved. */
    ticks: { version: number; at: number };
    /** The range as last seen, and when it last moved: `-1` for none. */
    range: { of: SheetRangeFacts | undefined; at: number };
}

/** What the cases on the ticked rows come to (east-workspace#1915, B5-6, B5-8), as the status line says it. */
export interface RecordTicksOffer {
    /** How many ticked rows can't act. */
    readonly cant: number;
    /** How many cases every ticked row is offered. */
    readonly common: number;
}

/**
 * The status line's words while rows are ticked: how many, of the rows shown — and, where the Record has an action
 * column, how many of them can't act, else that no case is offered to every one (B5-6, B5-8).
 *
 * @param ticked - How many rows are ticked
 * @param of - How many rows are shown
 * @param offer - What the cases on them come to; `undefined` where the Record has no action column
 * @param words - The Sheet's words: the counts in the viewer's language
 * @param noun - The Record's word for its rows
 * @returns The words; `undefined` while none is ticked
 */
export function ticksText(ticked: number, of: number, offer: RecordTicksOffer | undefined, words: SheetWords, noun: RecordNoun): string | undefined {
    if (ticked === 0) return undefined;
    const count = words.number(ticked);
    const total = words.number(of);
    if (offer !== undefined && offer.cant > 0) return m.selectedCant({ count, of: total, cant: words.number(offer.cant) });
    if (offer !== undefined && offer.common === 0) return m.selectedNothing({ count, of: total, noun: noun.singular });
    return m.selected({ count, of: total });
}

/** What {@link useRecordStatusLine} reads. */
export interface RecordStatusInput {
    /** The steps of the history the Record has told. */
    status: RecordStatus;
    /** The Sheet's notice: the last gesture's words, `null` once a step of the history moved past them. */
    notice: SheetNotice | null;
    /** How many gestures the Sheet has recorded. */
    gestures: number;
    /** The rows ticked. */
    ticks: RecordTicks;
    /** How many of the rows shown are ticked. */
    ticked: number;
    /** How many rows are shown. */
    of: number;
    /** What the cases on the ticked rows come to (B5-6, B5-8); `undefined` where the Record has no action column. */
    offer: RecordTicksOffer | undefined;
    /** Every issue holding Apply: what the words of an issue gone to count. */
    issues: readonly EditIssue[];
    /** The Sheet's words. */
    words: SheetWords;
    /** The Record's word for its rows. */
    noun: RecordNoun;
    /** The range of cells that stands (B1-8); `undefined` with none, and with the ring's cell alone. */
    range: SheetRangeFacts | undefined;
    /** A column's header, by its key: what a range's columns under the held ones are named by. */
    header: (key: string) => string;
}

/** What the status line says: its words — empty while no voice has any — and whether they say a gesture was refused. */
export interface RecordStatusLine {
    readonly text: string;
    readonly refused: boolean;
}

/** The line while no voice has words. */
const SILENT: RecordStatusLine = { text: "", refused: false };

/**
 * The status line's words (FR5): the notice, the step, the ticks or the range —
 * whichever spoke last and still has words — see the module docs.
 *
 * @param input - The voices, and what their words are made of
 * @returns The words, and whether they say a gesture was refused
 */
export function useRecordStatusLine(input: RecordStatusInput): RecordStatusLine {
    const { status, notice, gestures, ticks, ticked, of, offer, issues, words, noun, range, header } = input;
    const said = useSyncExternalStore(status.subscribe, status.said);
    const version = useSyncExternalStore(ticks.subscribe, ticks.version);
    const [order, setOrder] = useState<StatusOrder>(() => ({
        n: 0, notice: { of: notice, at: -1 }, step: { seq: said?.seq ?? 0, at: -1, gestures }, ticks: { version, at: -1 }, range: { of: range, at: -1 },
    }));
    // Each voice that has spoken since the last render, counted as it is read — state the render adjusts, never a ref it writes.
    let next = order;
    // The range is read first: a gesture that moves it and has words of its own — a paste lands its block and says what
    // it skipped — is heard over the range it left.
    if (!sameRange(next.range.of, range)) next = { ...next, n: next.n + 1, range: { of: range, at: range === undefined ? -1 : next.n + 1 } };
    if (!Object.is(next.notice.of, notice)) next = { ...next, n: next.n + 1, notice: { of: notice, at: notice === null ? -1 : next.n + 1 } };
    if (said !== undefined && said.seq !== next.step.seq) next = { ...next, n: next.n + 1, step: { seq: said.seq, at: next.n + 1, gestures } };
    if (version !== next.ticks.version) next = { ...next, n: next.n + 1, ticks: { version, at: next.n + 1 } };
    if (next !== order) setOrder(next);
    const voices: readonly { at: number; text: string | undefined; refused: boolean }[] = [
        { at: next.notice.at, text: notice === null ? undefined : recordNoticeText(notice, words, noun, issues), refused: noticeRefuses(notice) },
        { at: next.step.at, text: said === undefined || gestures !== next.step.gestures ? undefined : stepText(said.step, words, noun), refused: false },
        { at: next.ticks.at, text: ticksText(ticked, of, offer, words, noun), refused: false },
        { at: next.range.at, text: range === undefined ? undefined : rangeText(range, words, header), refused: false },
    ];
    let spoken: { at: number; line: RecordStatusLine } | undefined;
    for (const voice of voices) {
        if (voice.text !== undefined && (spoken === undefined || voice.at > spoken.at)) spoken = { at: voice.at, line: { text: voice.text, refused: voice.refused } };
    }
    return spoken?.line ?? SILENT;
}
