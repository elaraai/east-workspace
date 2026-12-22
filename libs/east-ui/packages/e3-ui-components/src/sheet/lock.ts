/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The lock (`../shared/lock.ts`) on a Sheet's rows, and a Record's: each row the source gives carries its own reason
 * (`locked`), and each is asked of again as the deployed record declares its sources now ({@link lockedRows}), so
 * every part that reads a row — its grid, its editor, its drops, its inspector — reads its lock off it.
 *
 * @packageDocumentation
 */
import { StringType, equalFor, some, type ValueTypeOf } from "@elaraai/east";
import type { SheetEditingType } from "@elaraai/e3-ui/internal";
import { getSomeorUndefined } from "@elaraai/east-ui-components";
import { defaultRecordRuntime } from "../platform/record-runtime.js";
import { sourceLock } from "../shared/lock.js";
import type { SheetRowValue } from "./values.js";

const stringEqual = equalFor(StringType);

/** Why a row is locked, as it carries it; `undefined` for a row that takes edits, and for none. */
export function rowLockReason(row: SheetRowValue | undefined): string | undefined {
    return row === undefined ? undefined : getSomeorUndefined(row.locked);
}

/**
 * The rows drawn, each carrying its lock as its record's sources stand now: a source loads write since the page was
 * built locks its rows too. The rows themselves where none is locked otherwise than it says.
 *
 * @param editing - The sheet's editing: its record, its keys and the sources loads write as the payload was built
 * @param rows - The rows, as the source gives them and the drafts leave them
 * @returns The rows
 */
export function lockedRows(editing: ValueTypeOf<typeof SheetEditingType>, rows: SheetRowValue[]): SheetRowValue[] {
    // A record of one source, or none loads write: every row's own answer stands.
    if (editing.externalSources.length === 0 && defaultRecordRuntime.externalSourcesOf(editing.sourceId).length === 0) return rows;
    let changed = false;
    const next = rows.map((row) => {
        const reason = sourceLock(editing, row.id);
        const held = rowLockReason(row);
        if (reason === undefined || (held !== undefined && stringEqual(held, reason))) return row;
        changed = true;
        return { ...row, locked: some(reason) };
    });
    return changed ? next : rows;
}
