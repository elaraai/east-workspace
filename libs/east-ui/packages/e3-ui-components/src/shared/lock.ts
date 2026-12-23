/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The lock (east-workspace#2063): whether a row takes no edit, and why — the
 * one rule every builder over a record asks. The schedule layer asks it of its
 * kinds' events and records, the Sheet and the Record of their rows, and the
 * Plan of the rows of its canvas.
 *
 * - **The rule** ({@link sourceLock}, {@link rowLock}). A row of a composite
 *   record is locked where its key names a source that loads write: what the
 *   page declares, what its payload was built with, and what the record as it
 *   is deployed now declares each say which do, and any of them locks it — so
 *   a redeploy that makes a source a load locks its rows on a page built
 *   before it. A collection inside one entry of a record (`orders#…`) is
 *   locked whole where that entry is. Then the app's own `locked` rule. A key
 *   still to be typed names no source, and is not locked.
 * - **When it moves** ({@link useRecordLocks}): a redeploy moves the lock with
 *   no edit and no read, and a builder drawing it draws again.
 * - **Its reason in words** ({@link lockText}). A reason crosses the wire as
 *   its canonical English — a row's `locked` is an `Option<String>`, the app's
 *   words among them — and is read back here ({@link readLockReason}) and said
 *   in the builder's own message table, which holds {@link LockWords}. An
 *   app's own reason shows as written.
 * - **Where a row came from** ({@link rowOrigin}): the record, and the source
 *   loads write that locks the row — what its tag says (`source-tag.tsx`). A
 *   row that carries its reason and no key reads it off that
 *   ({@link lockOrigin}).
 *
 * What a row's lock stops, and where a refusal is said, are each builder's.
 *
 * @packageDocumentation
 */

import { useCallback, useSyncExternalStore } from "react";
import { StringType, equalFor, type EastTypeValue, type option } from "@elaraai/east";
import { externalLockMessage } from "@elaraai/e3-ui/internal";
import { defaultRecordRuntime } from "../platform/record-runtime.js";

const stringEqual = equalFor(StringType);

// ── The rule ──────────────────────────────────────────────────────────────

/** The record a row is of, as an editing's wire names it. */
export interface LockedRecord {
    /** The record: its name, a path to it, or one of its entries (`orders#…`), for a collection inside that entry. */
    readonly sourceId: string;
    /** The record's key type; `none` for a collection inside one entry. */
    readonly keyType: option<EastTypeValue>;
    /** The sources loads write, as the payload was built with them. */
    readonly externalSources: readonly string[];
}

/** An entry's key's case, as the key prints: `.erp "ERP-1"`, `.erp (…)`, or `.erp` alone. */
const KEY_CASE = /^\.([A-Za-z_][A-Za-z0-9_]*)(?:$|[\s(])/;

/** The source of the record's entry a collection inside it is of, where loads write it. */
function entrySource(record: LockedRecord): string | undefined {
    const hash = record.sourceId.indexOf("#");
    const named = hash < 0 ? undefined : KEY_CASE.exec(record.sourceId.slice(hash + 1).trim())?.[1];
    if (named === undefined) return undefined;
    return [...record.externalSources, ...defaultRecordRuntime.externalSourcesOf(record.sourceId)].some((s) => stringEqual(s, named)) ? named : undefined;
}

/** Where a loaded row came from: its record, as an editing names it, and the source loads write that its key names. */
export interface RowOrigin {
    readonly record: string;
    readonly source: string;
}

/** Each origin, made once: what draws a row compares it by identity. */
const origins = new Map<string, RowOrigin>();
function originOf(record: string, source: string): RowOrigin {
    const key = `${record}\u0000${source}`;
    let origin = origins.get(key);
    if (origin === undefined) {
        origin = Object.freeze({ record, source });
        origins.set(key, origin);
    }
    return origin;
}

/**
 * Where a key's row came from, if a load wrote it: loads write the source its
 * key names — or, of a collection inside one entry, the entry's.
 *
 * @param record - The record
 * @param id - The row's key's text
 * @returns The origin, the same object for the same record and source; `undefined` for a key of a source of one's own,
 *   of a record of one source, or still to be typed
 */
export function rowOrigin(record: LockedRecord, id: string): RowOrigin | undefined {
    const source = record.keyType.type === "some"
        ? defaultRecordRuntime.externalSourceForId(record.sourceId, record.keyType.value, id, record.externalSources)
        : entrySource(record);
    return source === undefined ? undefined : originOf(record.sourceId, source);
}

/**
 * Why a key's row is locked for its source, whatever the row holds: a load
 * wrote it ({@link rowOrigin}).
 *
 * @param record - The record
 * @param id - The row's key's text
 * @returns The reason; `undefined` for a key of a source of one's own, of a record of one source, or still to be typed
 */
export function sourceLock(record: LockedRecord, id: string): string | undefined {
    const origin = rowOrigin(record, id);
    return origin === undefined ? undefined : externalLockMessage(origin.source);
}

/**
 * Why a row is locked: its source ({@link sourceLock}), which no rule of the
 * app's lifts, then the app's own `locked` rule, as the row says it.
 *
 * @param record - The record
 * @param id - The row's key's text
 * @param said - What the app's rule says of the row: its reason, `none` for a row it leaves open
 * @returns The reason; `undefined` for a row that takes edits
 */
export function rowLock(record: LockedRecord, id: string, said: option<string>): string | undefined {
    return sourceLock(record, id) ?? (said.type === "some" ? said.value : undefined);
}

/**
 * The version of what locks some records' rows: moves as a redeploy moves the
 * sources loads write, and draws the component that reads it again.
 *
 * @param sourceIds - The records, as their editings name them
 * @returns The version
 */
export function useRecordLocks(sourceIds: readonly string[]): number {
    // The records as one text, so an array made each render subscribes once.
    const key = [...new Set(sourceIds)].join("\u0000");
    const subscribe = useCallback((moved: () => void) => {
        const stops = key === "" ? [] : key.split("\u0000").map((id) => defaultRecordRuntime.subscribeRecord(id, moved));
        return () => { for (const stop of stops) stop(); };
    }, [key]);
    const version = useCallback(() => (key === "" ? 0 : key.split("\u0000").reduce((sum, id) => sum + defaultRecordRuntime.getRecordVersion(id), 0)), [key]);
    return useSyncExternalStore(subscribe, version, () => 0);
}

// ── Its reason, in words ──────────────────────────────────────────────────

/** Why a row is locked, as a message table words it. */
export type LockReason =
    /** Loads write its source. */
    | { readonly by: "source"; readonly source: string }
    /** The app's `locked` rule, which gave no words. */
    | { readonly by: "rule" }
    /** The app's `locked` rule, in the app's own words. */
    | { readonly by: "app"; readonly words: string }
    /** Whether it is locked could not be told — the rule threw, or its key could not be read — so it is held locked. */
    | { readonly by: "failed"; readonly what: "check" | "key" }
    /** Its row has not been read yet, so whether it is locked is not known. */
    | { readonly by: "unread" };

/** The canonical texts a reason crosses the wire as, beside a source's (`externalLockMessage`). */
export const LOCK_TEXT = {
    rule: "Locked",
    check: "Locked: lock check failed",
    key: "Locked: key check failed",
    unread: "Locked: row not loaded",
} as const;

/** A source's reason's fixed ends, to read one back by. */
const [SOURCE_HEAD, SOURCE_TAIL] = externalLockMessage("\u0000").split("\u0000") as [string, string];

/**
 * A reason read back from its canonical text: every one the lock makes itself,
 * and any other as the app's own words — none, where it wrote none.
 *
 * @param text - The reason, as a row's `locked` or {@link rowLock} gives it
 * @returns The reason
 */
export function readLockReason(text: string): LockReason {
    if (stringEqual(text, "") || stringEqual(text, LOCK_TEXT.rule)) return { by: "rule" };
    if (stringEqual(text, LOCK_TEXT.check)) return { by: "failed", what: "check" };
    if (stringEqual(text, LOCK_TEXT.key)) return { by: "failed", what: "key" };
    if (stringEqual(text, LOCK_TEXT.unread)) return { by: "unread" };
    return text.startsWith(SOURCE_HEAD) && text.endsWith(SOURCE_TAIL)
        ? { by: "source", source: text.slice(SOURCE_HEAD.length, text.length - SOURCE_TAIL.length) } : { by: "app", words: text };
}

/**
 * Where a row that carries its reason came from, read off it: the source loads
 * write that the reason names.
 *
 * @param record - The record, as its editing names it
 * @param reason - The reason, in its canonical text; none, for a row that takes edits
 * @returns The origin; `undefined` for a row locked for any other reason, and for none
 */
export function lockOrigin(record: string, reason: string | undefined): RowOrigin | undefined {
    if (reason === undefined) return undefined;
    const read = readLockReason(reason);
    return read.by === "source" ? originOf(record, read.source) : undefined;
}

/** A builder's words for a locked row, as its message table holds them. */
export interface LockWords {
    /** Why a row is locked: its tooltip, its inspector's notice, and what a gesture it refuses says. */
    readonly lockReason: (why: LockReason) => string;
    /** What a lock stops, under the reason in an inspector: `It can't be moved, changed or deleted.` */
    readonly lockStops: () => string;
    /**
     * Of several rows a gesture is made on, how many it leaves for their locks — `2 locked: left as they are` — and why,
     * where they are not on show with it: `why` holds each reason once, in words.
     */
    readonly lockLeft: (p: { readonly n: number; readonly count: string; readonly why?: string | undefined }) => string;
}

/** The English: what each builder's table starts from. */
export const lockWords: LockWords = {
    lockReason: (why) => {
        switch (why.by) {
            case "source": return externalLockMessage(why.source);
            case "rule": return LOCK_TEXT.rule;
            case "app": return why.words;
            case "failed": return LOCK_TEXT[why.what];
            case "unread": return LOCK_TEXT.unread;
        }
    },
    lockStops: () => "It can't be moved, changed or deleted.",
    lockLeft: ({ count, why }) => `${count} locked: left as they are${why === undefined ? "" : ` — ${why}`}`,
};

/**
 * A reason in a builder's words.
 *
 * @param reason - The reason, as {@link rowLock} gives it
 * @param words - The builder's message table
 * @returns The words
 */
export function lockText(reason: string, words: LockWords): string {
    return words.lockReason(readLockReason(reason));
}

/**
 * What a gesture made on several rows says of those it left for their locks:
 * how many, and why, each reason once in the order it met them.
 *
 * @param reasons - Each row left's reason
 * @param words - The builder's message table
 * @param count - Prints how many, in the app's locale
 * @returns The words: `2 locked: left as they are — Managed by external source "erp"`
 */
export function lockLeftText(reasons: readonly string[], words: LockWords, count: (n: number) => string): string {
    return words.lockLeft({ n: reasons.length, count: count(reasons.length), why: [...new Set(reasons.map((reason) => lockText(reason, words)))].join(", ") });
}

/**
 * What a gesture says whose every row is locked: of one row its reason, and of
 * several how many they are too.
 *
 * @param reasons - Each row's reason
 * @param words - The builder's message table
 * @param count - Prints how many, in the app's locale
 * @returns The words; `undefined` for none locked
 */
export function lockRefusedText(reasons: readonly string[], words: LockWords, count: (n: number) => string): string | undefined {
    const [first, ...rest] = reasons;
    return first === undefined ? undefined : rest.length === 0 ? lockText(first, words) : lockLeftText(reasons, words, count);
}
