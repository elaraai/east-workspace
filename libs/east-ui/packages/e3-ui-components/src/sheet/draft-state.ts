/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Presentation and local discard of a sheet's schema-checked drafts — an
 * entry's, or one line of a group's — over the shared draft presentation
 * (`src/editing/draft.ts`, #879).
 *
 * @packageDocumentation
 */
import { none, unchangedFor, variant, type EastType } from "@elaraai/east";
import { CLEAN_DRAFT, baselineOf, conflictMarks, presentDraft, type DraftPresentation as EntryPresentation } from "@elaraai/east-ui-components/internal";
import { type BatchReadiness } from "@elaraai/east-ui-components";
import type { SheetConflictCells } from "./conflict-cells.js";
import type { EntryVersion, SheetTransactions } from "./transactions.js";
import { SHEET_WORDS, issueText, type SheetWords } from "./words.js";

/**
 * How a row presents: its draft's presentation — none for a row nobody drafted — its numbers outside their bounds, and
 * where its conflicts stand among its cells from data.
 */
export interface DraftPresentation extends EntryPresentation {
    /**
     * Each number the row holds outside its field's bounds (#1585), by the cell it is drawn in, and what it says there:
     * the cells that wear the warn wash a field still missing wears — any row's, a stored one nobody changed among them.
     * None for none.
     */
    readonly bounds?: ReadonlyMap<string, string> | undefined;
    /**
     * Where the row's conflicts not yet chosen stand among its cells from data, where the sheet's reads place any of
     * them (east-workspace#1915, B3, `conflict-cells.ts`): the cells that wear the ring for those, and where the rest
     * are by their steps. `undefined` where the reads place none: every conflict is where `conflicts` says.
     */
    readonly conflictCells?: SheetConflictCells | undefined;
}

/**
 * A group's own draft: the entry's — or, on a sheet with loose rows between
 * its groups (#846), whose drafts are entry variants, the group arm's.
 */
function groupDraftOf(type: EastType, draft: unknown): Record<string, unknown> | undefined {
    if (draft === undefined) return undefined;
    return (type.type === "Variant" ? (draft as { value: unknown }).value : draft) as Record<string, unknown>;
}

/** Read a child by its internal wire identity, never its current screen position. */
function childOf(type: EastType, entry: EntryVersion | undefined, field: string, key: string): unknown {
    const index = entry?.wire?.lines.findIndex(line => line.key === key) ?? -1;
    const group = groupDraftOf(type, entry?.draft);
    if (index < 0 || group === undefined) return undefined;
    return (group[field] as unknown[])[index];
}

/**
 * Derive row affordances from the exact draft schema and acknowledged
 * baseline. The issues are the sheet's words (#861): the renderer's own read
 * back from their canonical English, an author's as written.
 *
 * @param session - The editing session
 * @param type - The entry's draft type — on a sheet with loose rows (#846), the variant of a group and a row
 * @param field - A group's children field
 * @param id - The entry
 * @param child - A line's key
 * @param readiness - The session's readiness, for the author's issues
 * @param words - The sheet's words
 * @returns The presentation
 */
export function draftPresentation(session: SheetTransactions, type: EastType, field: string | undefined, id: string, child?: string, readiness?: BatchReadiness, words: SheetWords = SHEET_WORDS): DraftPresentation {
    const entry = session.entries.get(id);
    if (entry?.draft === undefined) return CLEAN_DRAFT;
    const points = session.conflicts.get(id)?.points;
    // A row moved under another key is the row it was, edited (east-workspace#1709): never a new one to discard.
    const original = baselineOf(session, id);
    // A conflict's steps run from the entry, whatever row of it is presented.
    const entryType = type;
    let current: unknown = entry.draft;
    let before = original?.draft;
    let row: number | undefined;
    if (child !== undefined) {
        const groupType = type.type === "Variant" ? type.cases["group"] : type;
        if (field === undefined || groupType?.type !== "Struct" || groupType.fields[field]?.type !== "Array") return CLEAN_DRAFT;
        current = childOf(type, entry, field, child);
        before = childOf(type, original, field, child);
        type = groupType.fields[field].value;
        if (current === undefined) return CLEAN_DRAFT;
        row = entry.wire?.lines.findIndex(line => line.key === child) ?? -1;
    }
    // A row never applied is dropped by its discard only while no request for its source is unresolved — the session's
    // own, or another view's: one the session has sent may have landed, and a gesture is taken meanwhile all the same.
    const presented = presentDraft({
        type, current, before, entry: id, row, readiness, writable: session.writable && session.canDiscard,
        text: (message) => issueText(message, words),
    });
    // Where it holds a conflict not yet chosen: the cells that wear the warn ring, or the row whole.
    const conflicts = conflictMarks(points, entryType, child === undefined || field === undefined || row === undefined ? undefined : { field, index: row });
    return conflicts === undefined ? presented : { ...presented, conflicts };
}

/**
 * How many fields a draft changes against the one its entry began from: a
 * struct's fields counted one by one, any other draft as one field.
 *
 * @param type - The entry's draft type
 * @returns The count, from the draft the entry began from and the draft as it stands
 */
export function draftChanges(type: EastType): (before: unknown, current: unknown) => number {
    if (type.type !== "Struct") {
        const equal = unchangedFor(type);
        return (before, current) => (equal(before, current) ? 0 : 1);
    }
    const fields = Object.entries(type.fields).map(([name, field]) => ({ name, equal: unchangedFor(field) }));
    return (before, current) => {
        const was = before as Record<string, unknown>;
        const now = current as Record<string, unknown>;
        return fields.reduce((n, field) => (field.equal(was[field.name], now[field.name]) ? n : n + 1), 0);
    };
}

/**
 * Discard only a never-applied row/group or child, as one ordinary undoable gesture — and only while no request for
 * its source is unresolved: a row the session has sent may have landed, and put back to nothing it would be a removal
 * to save, never a draft dropped. A row moved under another key is the row its source holds under the key it left
 * (east-workspace#1709), never one to discard: dropped under its new key, its removal under the old one would stand.
 *
 * @param session - The editing session
 * @param type - The entry's draft type — on a sheet with loose rows (#846), the variant of a group and a row
 * @param field - A group's children field
 * @param id - The entry
 * @param child - A line's key
 * @returns Whether the draft was discarded
 */
export function discardDraft(session: SheetTransactions, type: EastType, field: string | undefined, id: string, child?: string): boolean {
    if (!session.writable || !session.canDiscard) return false;
    const before = session.entries.get(id);
    if (before?.draft === undefined || before.wire === undefined) return false;
    const baseline = baselineOf(session, id);
    if (child === undefined) {
        if (baseline?.draft !== undefined) return false;
        return session.record([{ id, before, after: { draft: undefined, wire: undefined, place: none } }], "discard", "Discard new row");
    }
    if (field === undefined || childOf(type, baseline, field, child) !== undefined) return false;
    const index = before.wire.lines.findIndex(line => line.key === child);
    if (index < 0) return false;
    const group = groupDraftOf(type, before.draft)!;
    const children = group[field] as unknown[];
    const kept = { ...group, [field]: children.filter((_, i) => i !== index) };
    const after: EntryVersion = {
        ...before,
        draft: type.type === "Variant" ? variant("group", kept) : kept,
        wire: { ...before.wire, lines: before.wire.lines.filter((_, i) => i !== index) },
    };
    return session.record([{ id, before, after }], "discard", "Discard new row");
}
