/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Entries of the pages record read by key, through a source of the page
 * library's slice (east-workspace#1892) — what a surface that pages the
 * record reads of the pages it shows, in place of the record whole: the page
 * in its frame, the pages its visuals' clicks open, and the pages its
 * project's alerts are on.
 *
 * What it reads is a pages record of those entries alone — a few keys' worth,
 * each key's entry in one request — so what reads a page from the pages
 * record (`page-entry.ts`: a page's layout, a click's target's starting
 * filters, an alert's visual) reads it from this as it stands, with nothing
 * of its own for a record read by key.
 *
 * @packageDocumentation
 */

import { useCallback, useMemo, useRef, useState } from "react";
import { ArrayType, SortedMap, SortedSet, StringType, compareFor, equalFor, isValueOf, none, printFor, variant, type ValueTypeOf } from "@elaraai/east";
import type { RecordSliceBindType, RecordSliceEntry, RecordSliceWhereType } from "@elaraai/east-ui/internal";
import { StudioEntryType, StudioKeyType, type StudioPagesType } from "@elaraai/e3-ui/internal";
import { useDataStable, useTrackedEvaluation } from "@elaraai/east-ui-components";
import { recordSlicePage, recordSliceRows } from "@elaraai/east-ui-components/internal";
import { entryRow } from "../shared/records/entry-row.js";

/** A source's part of a slice. */
type Part = ValueTypeOf<RecordSliceBindType>;
/** A page's key. */
type Key = ValueTypeOf<typeof StudioKeyType>;
/** One entry of the pages record. */
type Entry = ValueTypeOf<typeof StudioEntryType>;
/** The pages record: here, the entries read by key alone. */
type Pages = ValueTypeOf<typeof StudioPagesType>;

/** The record's key order: what its entries, and the keys asked of it, are collected in. */
const keyOrder = compareFor(StudioKeyType);
/** One list of keys told from another. */
const keysEqual = equalFor(ArrayType(StudioKeyType));
const textEqual = equalFor(StringType);
/** A String field's value, as a narrowing holds it. */
const printText = printFor(StringType);

/** The pages' field a project's pages are narrowed by. */
const PROJECT_FIELD = "project";
/** The most of a project's pages read for a builder in a library's frame: what a visual's click may open is picked among them. */
const PROJECT_PAGES = 200n;

/** What {@link useEntries} read. */
export interface EntriesRead {
    /** The entries the record holds under the keys asked, by key: a pages record of those alone. One it holds none under is left out. */
    readonly pages: Pages;
    /** Whether every key asked has been answered — at least once: while a newer read is on its way, the last one stands. */
    readonly ready: boolean;
    /** Why the entries could not be read; `undefined` while they can. */
    readonly error: string | undefined;
    /** Asks again, after a read that failed. */
    readonly retry: () => void;
}

/**
 * Reads the entries the pages record holds under some keys, through a source
 * of the library's slice: each key's entry, in one request, and again as the
 * record moves. The last complete read stands while a newer one is on its
 * way, so what is drawn from it never blinks.
 *
 * @param part - The source's part of the slice the entries are read through; `undefined`, nothing is read
 * @param keys - The keys asked: any order, a key more than once read once
 * @returns The entries read, whether they are all read, and what failed
 */
export function useEntries(part: Part | undefined, keys: readonly Key[]): EntriesRead {
    // The keys asked, each once and in the record's key order — a set of them, as East collects keys — and the same list
    // while the keys asked are the same, so the same keys asked again read nothing again.
    const asked = useDataStable(useMemo(() => [...new SortedSet<Key>(keys, keyOrder)], [keys]), keysEqual);
    const [attempt, setAttempt] = useState(0);
    const read = useCallback((): { readonly asked: readonly Key[]; readonly pages: Pages } | undefined => {
        if (part === undefined || asked.length === 0) return { asked, pages: new SortedMap<Key, Entry>([], keyOrder) };
        const rows = recordSliceRows(part, asked);
        if (rows.type === "none") return undefined;
        const held: [Key, Entry][] = [];
        rows.value.forEach((row, at) => {
            if (row.type === "some" && isValueOf(row.value, StudioEntryType)) held.push([asked[at]!, row.value as Entry]);
        });
        return { asked, pages: new SortedMap<Key, Entry>(held, keyOrder) };
        // `attempt` asks again after a read that failed.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [part, asked, attempt]);
    const { result } = useTrackedEvaluation(read);
    // The last complete read, and the list of keys it answered: what stands while those keys are read again.
    const last = useRef<{ readonly asked: readonly Key[]; readonly pages: Pages } | undefined>(undefined);
    if (result.ok && result.value !== undefined) last.current = result.value;
    const standing = last.current !== undefined && Object.is(last.current.asked, asked) ? last.current : undefined;
    const retry = useCallback(() => setAttempt((n) => n + 1), []);
    const none = useMemo((): Pages => new SortedMap<Key, Entry>([], keyOrder), []);
    return {
        pages: standing?.pages ?? none,
        ready: standing !== undefined,
        error: result.ok || standing !== undefined ? undefined : result.error instanceof Error ? result.error.message : String(result.error),
        retry,
    };
}

/**
 * A project's pages, read through the `rows` source of the library's slice
 * under a narrowing of its own — the project, through the index its rail
 * narrows by project with — never the record whole: what a builder in the
 * library's frame offers a visual's click to open (east-workspace#1892). The
 * first {@link PROJECT_PAGES} of them, in the index's order. A source whose
 * rail offers no project narrows by none, and reads none: its builder's
 * clicks open the pages they already name.
 *
 * It never writes the rail: the narrowing is the read's own, so the library's
 * cards and its count stay as the rail has them.
 *
 * @param part - The `rows` source's part of the slice; `undefined`, nothing is read
 * @param project - The project
 * @returns The project's pages read, by key: a pages record of those alone — empty until they land
 */
export function useProjectPages(part: Part | undefined, project: string): Pages {
    const narrows = useMemo(() => part?.config.fields.some((field) => textEqual(field.fieldId, PROJECT_FIELD)) === true, [part]);
    const read = useCallback((): Pages | undefined => {
        if (part === undefined || !narrows) return new SortedMap<Key, Entry>([], keyOrder);
        const where: ValueTypeOf<RecordSliceWhereType> = new Map([[PROJECT_FIELD, variant("values", [printText(project)])]]);
        const entries = recordSlicePage(part, { where, area: none }, 0n, PROJECT_PAGES);
        if (entries.type === "none") return undefined;
        const held: [Key, Entry][] = [];
        for (const entry of entries.value as RecordSliceEntry[]) {
            const row = entryRow(entry);
            if (isValueOf(entry.key, StudioKeyType) && isValueOf(row, StudioEntryType)) held.push([entry.key as Key, row as Entry]);
        }
        return new SortedMap<Key, Entry>(held, keyOrder);
    }, [part, narrows, project]);
    const { result } = useTrackedEvaluation(read);
    const last = useRef<Pages | undefined>(undefined);
    if (result.ok && result.value !== undefined) last.current = result.value;
    const nothing = useMemo((): Pages => new SortedMap<Key, Entry>([], keyOrder), []);
    return last.current ?? nothing;
}
