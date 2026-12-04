/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Rows of a record read by key, through a source of a library's slice
 * (east-workspace#1892, #1896) — what a surface that pages a record reads of
 * the rows it shows, in place of the record whole: the page a page library
 * shows in its frame, the saved query a query library runs and edits there.
 *
 * What it reads is the record's own form — its rows by key, in the record's
 * key order — holding those rows alone: a few keys' worth, every key's row in
 * one request. So what reads a row from the record reads it from this as it
 * stands, with nothing of its own for a record read by key.
 *
 * @packageDocumentation
 */

import { useCallback, useMemo, useState } from "react";
import { ArrayType, SortedMap, SortedSet, compareFor, equalFor, isValueOf, type EastType, type ValueTypeOf } from "@elaraai/east";
import type { RecordSliceBindType } from "@elaraai/east-ui/internal";
import { useDataStable, useTrackedEvaluation } from "@elaraai/east-ui-components";
import { recordSliceRows } from "@elaraai/east-ui-components/internal";
import { messageOf } from "../message.js";

/** A source's part of a slice. */
type Part = ValueTypeOf<RecordSliceBindType>;

/** What {@link useRowsByKey} read. */
export interface RowsByKey<K, V> {
    /** The rows the record holds under the keys asked, by key, in the record's key order. A key it holds none under is left out. */
    readonly rows: SortedMap<K, V>;
    /** Whether every key asked has been answered — at least once: while a newer read is on its way, the last one stands. */
    readonly ready: boolean;
    /** Why the rows could not be read; `undefined` while they can. */
    readonly error: string | undefined;
    /** Asks again, after a read that failed. */
    readonly retry: () => void;
}

/**
 * Reads the rows a record holds under some keys, through a source of a
 * library's slice: each key's row, in one request, and again as the record
 * moves. The last complete read stands while a newer one is on its way, so
 * what is drawn from it never blinks.
 *
 * @typeParam KT - The record's key type
 * @typeParam VT - The record's row type
 * @param part - The source's part of the slice the rows are read through; `undefined`, nothing is read
 * @param keys - The keys asked: any order, a key more than once read once
 * @param keyType - The record's key type, a constant of its module
 * @param rowType - The record's row type, a constant of its module
 * @returns The rows read, whether they are all read, and what failed
 */
export function useRowsByKey<KT extends EastType, VT extends EastType>(
    part: Part | undefined, keys: readonly ValueTypeOf<KT>[], keyType: KT, rowType: VT,
): RowsByKey<ValueTypeOf<KT>, ValueTypeOf<VT>> {
    type K = ValueTypeOf<KT>;
    type V = ValueTypeOf<VT>;
    // The record's key order — what its rows, and the keys asked of it, are collected in — and one list of keys told
    // from another.
    const keyOrder = useMemo(() => compareFor(keyType) as (a: K, b: K) => number, [keyType]);
    const keysEqual = useMemo(() => equalFor(ArrayType(keyType)) as (a: K[], b: K[]) => boolean, [keyType]);
    // The keys asked, each once and in the record's key order — a set of them, as East collects keys — and the same list
    // while the keys asked are the same, so the same keys asked again read nothing again.
    const asked = useDataStable(useMemo(() => [...new SortedSet<K>(keys, keyOrder)], [keys, keyOrder]), keysEqual);
    const [attempt, setAttempt] = useState(0);
    const read = useCallback((): { readonly asked: readonly K[]; readonly rows: SortedMap<K, V> } | undefined => {
        // `attempt` asks again after a read that failed.
        void attempt;
        if (part === undefined || asked.length === 0) return { asked, rows: new SortedMap<K, V>([], keyOrder) };
        const found = recordSliceRows(part, asked);
        if (found.type === "none") return undefined;
        const held: [K, V][] = [];
        found.value.forEach((row, at) => {
            if (row.type === "some" && isValueOf(row.value, rowType)) held.push([asked[at]!, row.value as V]);
        });
        return { asked, rows: new SortedMap<K, V>(held, keyOrder) };
    }, [part, asked, keyOrder, rowType, attempt]);
    const { result } = useTrackedEvaluation(read);
    // The last complete read, and the list of keys it answered: what stands while those keys are read again.
    const [last, setLast] = useState<{ readonly asked: readonly K[]; readonly rows: SortedMap<K, V> } | undefined>(undefined);
    const current = result.ok ? result.value : undefined;
    if (current !== undefined && !Object.is(last, current)) {
        setLast(current);
    }
    const standing = current !== undefined && Object.is(current.asked, asked)
        ? current
        : last !== undefined && Object.is(last.asked, asked) ? last : undefined;
    const retry = useCallback(() => setAttempt((n) => n + 1), []);
    const nothing = useMemo(() => new SortedMap<K, V>([], keyOrder), [keyOrder]);
    return {
        rows: standing?.rows ?? nothing,
        ready: standing !== undefined,
        error: result.ok || standing !== undefined ? undefined : messageOf(result.error),
        retry,
    };
}
