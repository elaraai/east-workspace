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

import { useCallback, useMemo, useState } from "react";
import { SortedMap, StringType, compareFor, equalFor, isValueOf, none, printFor, variant, type ValueTypeOf } from "@elaraai/east";
import { recordSliceBase, recordSliceScopedWhere, type RecordSliceBindType, type RecordSliceEntry, type RecordSliceWhereType } from "@elaraai/east-ui/internal";
import { StudioEntryType, StudioKeyType, type StudioPagesType } from "@elaraai/e3-ui/internal";
import { useTrackedEvaluation } from "@elaraai/east-ui-components";
import { recordSlicePage } from "@elaraai/east-ui-components/internal";
import { entryRow } from "../shared/records/entry-row.js";
import { useRowsByKey } from "../shared/records/rows-by-key.js";

/** A source's part of a slice. */
type Part = ValueTypeOf<RecordSliceBindType>;
/** A page's key. */
type Key = ValueTypeOf<typeof StudioKeyType>;
/** One entry of the pages record. */
type Entry = ValueTypeOf<typeof StudioEntryType>;
/** The pages record: here, the entries read by key alone. */
type Pages = ValueTypeOf<typeof StudioPagesType>;

/** The record's key order: what its entries are collected in. */
const keyOrder = compareFor(StudioKeyType);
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
 * of the library's slice (`shared/records/rows-by-key.ts`): each key's entry,
 * in one request, and again as the record moves. The last complete read
 * stands while a newer one is on its way, so what is drawn from it never
 * blinks.
 *
 * @param part - The source's part of the slice the entries are read through; `undefined`, nothing is read
 * @param keys - The keys asked: any order, a key more than once read once
 * @returns The entries read, whether they are all read, and what failed
 */
export function useEntries(part: Part | undefined, keys: readonly Key[]): EntriesRead {
    // The shared read of a record's rows by key, over the pages record's own types.
    const { rows, ready, error, retry } = useRowsByKey(part, keys, StudioKeyType, StudioEntryType);
    return useMemo(() => ({ pages: rows, ready, error, retry }), [rows, ready, error, retry]);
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
/** Whether an unknown item from `recordSlicePage` has the shape of a `RecordSliceEntry`. */
function isSliceEntry(value: unknown): value is RecordSliceEntry {
    return typeof value === "object" && value !== null && "key" in value;
}

export function useProjectPages(part: Part | undefined, project: string): Pages {
    const narrows = useMemo(
        () => part !== undefined && (part.config.fields.some((field) => textEqual(field.fieldId, PROJECT_FIELD)) || recordSliceBase(part).has(PROJECT_FIELD)),
        [part],
    );
    const read = useCallback((): Pages | undefined => {
        if (part === undefined || !narrows) return new SortedMap<Key, Entry>([], keyOrder);
        // Carry the source's scope (e.g. `kind: ["page"]`) alongside the project so the planner matches its scoped index.
        const where: ValueTypeOf<RecordSliceWhereType> = recordSliceScopedWhere(
            part,
            new Map([[PROJECT_FIELD, variant("values", [printText(project)])]]),
        );
        const entries = recordSlicePage(part, { where, area: none }, 0n, PROJECT_PAGES);
        if (entries.type === "none") return undefined;
        const held: [Key, Entry][] = [];
        for (const entry of entries.value) {
            if (!isSliceEntry(entry)) continue;
            const row = entryRow(entry);
            if (isValueOf(entry.key, StudioKeyType) && isValueOf(row, StudioEntryType)) held.push([entry.key as Key, row as Entry]);
        }
        return new SortedMap<Key, Entry>(held, keyOrder);
    }, [part, narrows, project]);
    const { result } = useTrackedEvaluation(read);
    const [last, setLast] = useState<{ readonly project: string; readonly pages: Pages } | undefined>(undefined);
    const current = result.ok ? result.value : undefined;
    if (current !== undefined && (last === undefined || !textEqual(last.project, project) || !Object.is(last.pages, current))) {
        setLast({ project, pages: current });
    }
    const standing = current ?? (last !== undefined && textEqual(last.project, project) ? last.pages : undefined);
    const nothing = useMemo((): Pages => new SortedMap<Key, Entry>([], keyOrder), []);
    return standing ?? nothing;
}
