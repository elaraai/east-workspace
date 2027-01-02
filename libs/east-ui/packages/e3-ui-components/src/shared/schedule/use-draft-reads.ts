/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A builder's drafts, each read by its kind's own function (east-workspace#2172):
 * the Roster's duties and the Allocation's bookings, whose `read` gives a row's
 * roles and its answers to the kind's colourings.
 *
 * - **What a draft was read by may read more than its row**: a colouring may
 *   read the page's state, or another record. So the drafts are read in one
 *   tracked evaluation, and what it read beside them moving reads them again,
 *   with no gesture made.
 * - **While it reads nothing beside them, a draft is read once.** A run may
 *   leave thousands of drafts: a gesture then reads those it made, and no other.
 *   A draft read in an evaluation that did read something is read in every one
 *   after, so what it read stays heard.
 * - **Another `read` reads every draft again**: a payload built again may read
 *   the same row another way.
 * - **A draft is the same object while it reads the same**, and its bytes are
 *   encoded once: a session keeps an entry's version the same object until a
 *   gesture replaces it.
 *
 * @packageDocumentation
 */

import { useCallback, useRef } from "react";
import { StringType, equalFor, type EastTypeValue } from "@elaraai/east";
import { useTrackedEvaluation, type EntryVersion } from "@elaraai/east-ui-components";
import type { ScheduleEditing, ScheduleEntryRef } from "./editing.js";
import { draftedRow, rowCodec } from "./records.js";

const stringEqual = equalFor(StringType);

/** A kind whose drafts are read. */
export interface DraftReadsKind<R extends object> {
    /** What its session is named by in the editing: its slot. */
    readonly key: string;
    /** Its rows' type. */
    readonly rowType: EastTypeValue;
    /** Reads a row, from its bytes and its key's text. */
    readonly read: (row: Uint8Array, id: string) => R;
    /** Whether two readings of a row say the same. */
    readonly same: (a: R, b: R) => boolean;
}

/** A draft as its kind reads it, with its row and the row's bytes. */
export type DraftRead<R extends object> = R & { readonly bytes: Uint8Array; readonly row: unknown };

/** A kind's drafts, by key: `undefined` for a row its draft removes. */
export type DraftReads<R extends object> = ReadonlyMap<string, DraftRead<R> | undefined>;

/** One evaluation of the drafts: whether it read nothing beside them, known once it has ended. */
interface Evaluation { alone: boolean }

/** A draft as it was last read: under which key, by which function, and in which evaluation. */
interface Held<R extends object> { readonly id: string; readonly by: DraftReadsKind<R>["read"]; readonly during: Evaluation; readonly draft: DraftRead<R> }

/**
 * Every kind's drafts, read by the kind's own function (see the module docs).
 *
 * @typeParam R - What a kind reads of a row
 * @param schedule - The shared editing over the kinds' records
 * @param kinds - The kinds, memoised: a new array evaluates the drafts again
 * @returns Each kind's drafts, by its key: a map for every kind given, empty for one with no draft
 * @throws What a kind's `read` throws
 */
export function useDraftReads<R extends object>(schedule: Pick<ScheduleEditing, "drafts" | "sessions" | "draftsOf">, kinds: readonly DraftReadsKind<R>[]): ReadonlyMap<string, DraftReads<R>> {
    const cache = useRef(new WeakMap<EntryVersion<ScheduleEntryRef>, Held<R>>());
    const { drafts, sessions, draftsOf } = schedule;
    const readDrafts = useCallback(() => {
        const during: Evaluation = { alone: false };
        const reads = new Map<string, DraftReads<R>>();
        for (const kind of kinds) {
            const session = sessions.find((part) => stringEqual(part.kind, kind.key))?.session;
            const codec = rowCodec(kind.rowType);
            const rows = new Map<string, DraftRead<R> | undefined>();
            for (const id of draftsOf(kind.key).keys()) {
                const entry = session?.entries.get(id);
                const drafted = draftedRow(entry);
                if (entry === undefined || drafted === undefined) { rows.set(id, undefined); continue; }
                const was = cache.current.get(entry);
                if (was !== undefined && was.during.alone && Object.is(was.by, kind.read) && stringEqual(was.id, id)) { rows.set(id, was.draft); continue; }
                const bytes = was?.draft.bytes ?? codec.encode(drafted.row);
                const read = kind.read(bytes, id);
                const draft = was !== undefined && kind.same(was.draft, read) ? was.draft : { ...read, bytes, row: drafted.row };
                cache.current.set(entry, { id, by: kind.read, during, draft });
                rows.set(id, draft);
            }
            reads.set(kind.key, rows);
        }
        return { during, reads };
        // The sessions are mutable: the drafts move with every gesture, and say when.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [drafts, kinds]);
    const { result, deps } = useTrackedEvaluation(readDrafts);
    if (!result.ok) throw result.error;
    result.value.during.alone = [...deps.values()].every((keys) => keys.size === 0);
    return result.value.reads;
}
