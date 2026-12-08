/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Shared fail-closed row-lock helpers for `<Sheet>` and `<Record>`.
 *
 * Checks both the wire row's `locked: Option<String>` and live/compiled
 * composite external source membership (catching newly-external sources after
 * a workspace redeploy before a page reload).
 *
 * @packageDocumentation
 */
import { useCallback, useSyncExternalStore } from "react";
import { StringType, equalFor, some, type ValueTypeOf } from "@elaraai/east";
import { externalLockMessage, type SheetEditingType } from "@elaraai/e3-ui/internal";
import { defaultRecordRuntime } from "../platform/record-runtime.js";
import type { SheetRowValue } from "./values.js";

const stringEqual = equalFor(StringType);

/** Returns the row's lock reason string when locked (`some(reason)`), else `undefined`. */
export function rowLockReason(row: SheetRowValue | undefined): string | undefined {
    return row !== undefined && row.locked.type === "some" ? row.locked.value : undefined;
}

/**
 * Checks whether an entry id belongs to an external composite source —
 * consulting both the compiled `editing.externalSources` and any newly-external
 * sources learned from a refreshed deployed signature.
 */
export function externalLockForSheetId(
    editing: ValueTypeOf<typeof SheetEditingType>,
    id: string,
): string | undefined {
    if (editing.keyType.type !== "some") return undefined;
    const ext = defaultRecordRuntime.externalSourceForId(
        editing.sourceId,
        editing.keyType.value,
        id,
        editing.externalSources,
    );
    return ext === undefined ? undefined : externalLockMessage(ext);
}

/**
 * For `<Sheet record={rec} entry={{ key, rows, id }} />` (`sourceId = "${name}#${keyText}"`,
 * `keyType = none`), checks whether the parent record entry's Variant tag belongs to a
 * compiled or live post-redeploy external source.
 */
export function entryExternalLockForSheet(
    editing: ValueTypeOf<typeof SheetEditingType>,
): string | undefined {
    if (editing.keyType.type !== "none") return undefined;
    const hash = editing.sourceId.indexOf("#");
    if (hash < 0) return undefined;
    const entryKey = editing.sourceId.slice(hash + 1).trim();
    const tagMatch = /^\.([A-Za-z_][A-Za-z0-9_]*)(?:$|[\s(])/.exec(entryKey);
    if (tagMatch === null) return undefined;
    const tag = tagMatch[1]!;
    const live = defaultRecordRuntime.deployedExternalSourcesOf(editing.sourceId);
    if (editing.externalSources.some((s) => stringEqual(s, tag)) || live.some((s) => stringEqual(s, tag))) {
        return externalLockMessage(tag);
    }
    return undefined;
}

/**
 * Stamps any live post-redeploy external-source locks onto rendered `SheetRowValue`s
 * whose wire `locked` was `none`. Returns `rows` by identity when nothing changed.
 */
export function stampLiveExternalLocks(
    editing: ValueTypeOf<typeof SheetEditingType>,
    rows: readonly SheetRowValue[],
): SheetRowValue[] {
    if (rows.length === 0) return rows as SheetRowValue[];
    const entryLock = entryExternalLockForSheet(editing);
    if (entryLock === undefined && editing.keyType.type !== "some") return rows as SheetRowValue[];
    const live = defaultRecordRuntime.deployedExternalSourcesOf(editing.sourceId);
    if (entryLock === undefined && live.length === 0 && editing.externalSources.length === 0) {
        return rows as SheetRowValue[];
    }
    let changed = false;
    const next = rows.map((row) => {
        if (row.locked.type === "some") return row;
        const reason = entryLock ?? externalLockForSheetId(editing, row.id);
        if (reason === undefined) return row;
        changed = true;
        return { ...row, locked: some(reason) };
    });
    return changed ? next : (rows as SheetRowValue[]);
}

/** Subscribes a Sheet/Record component to live `RecordRuntime` drift updates for `sourceId`. */
export function useSheetRecordDriftVersion(sourceId: string): number {
    const subscribe = useCallback((cb: () => void) => defaultRecordRuntime.subscribeRecord(sourceId, cb), [sourceId]);
    const getSnapshot = useCallback(() => defaultRecordRuntime.getRecordVersion(sourceId), [sourceId]);
    return useSyncExternalStore(subscribe, getSnapshot, () => 0);
}
