/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** Exact post-Save feedback, shared by every indexed record editor. */
import { useCallback, useLayoutEffect, useMemo, useSyncExternalStore, type MouseEvent } from "react";
import { Box, chakra, type SystemStyleObject } from "@chakra-ui/react";
import { StringType, decodeBeast2For, encodeBeast2For, equalFor, none, some, type option, type ValueTypeOf } from "@elaraai/east";
import { RecordSliceWhereType, type RecordSliceBindType } from "@elaraai/east-ui/internal";
import type { EditSessionBinding, HeldRows } from "../../editing/session.js";
import { recordSliceContainsAll } from "../../platform/slice/record.js";
import { getStore } from "../../platform/state-runtime.js";
import type { UIStoreInterface } from "../../platform/state-store.js";
import { useTrackedEvaluation } from "../../reactive/index.js";
import { awaitTracked } from "../../reactive/tracked.js";
import { loadingMessages } from "../../collections/loading/messages.js";
import { useSlotStyles } from "../../theme/slot-styles.js";

type Slice = ValueTypeOf<RecordSliceBindType>;
type Where = ValueTypeOf<RecordSliceWhereType>;
type Prepare = NonNullable<EditSessionBinding<unknown>["prepare"]>;
const same = equalFor(RecordSliceWhereType);
const sameRevision = equalFor(StringType);
const encode = encodeBeast2For(RecordSliceWhereType);
const decode = decodeBeast2For(RecordSliceWhereType);

/** Keep membership facts, never decoded pages. A revision change restarts the
 * check. Every entry is asked of the narrowing in one read (#1596), however
 * many there are; a binding that batches none of its reads is asked a small
 * batch of missing identities at a time. An entry whose row the Save holds at
 * the revision checked — what its request began from, or what its confirmation
 * read back — is checked by that row, never read by its key again. */
function membership(slice: Slice, where: Where, ids: readonly string[], revision: () => option<string>, held: HeldRows | undefined) {
    let at: string | undefined;
    const results = new Map<string, boolean>();
    return (): option<ReadonlyMap<string, boolean>> => {
        const before = revision();
        if (before.type === "none") { at = undefined; results.clear(); return none; }
        if (at === undefined || !sameRevision(at, before.value)) { at = before.value; results.clear(); }
        const rows = held !== undefined && sameRevision(held.revision, before.value) ? held.rows : undefined;
        const all = recordSliceContainsAll(slice, where, ids, rows);
        if (all !== undefined) {
            const moved = revision();
            return moved.type === "none" || !sameRevision(before.value, moved.value) ? none : all;
        }
        let pending = 0;
        for (const id of ids) {
            if (results.has(id)) continue;
            const row = rows?.get(id);
            const included = row === undefined ? slice.contains(where, id) : slice.containsRow(where, id, row);
            if (included.type === "some") results.set(id, included.value);
            else if (++pending === 8) break;
        }
        const after = revision();
        if (after.type === "none" || !sameRevision(before.value, after.value)) { at = undefined; results.clear(); return none; }
        return results.size === ids.length ? some(results) : none;
    };
}

/** Ephemeral feedback follows the UI store's lifetime, like the session. */
class SaveNotice {
    private version = 0;
    private listeners = new Set<() => void>();
    private generation = 0;
    where: Where | undefined;
    count = 0;
    pending = false;
    error: string | undefined;
    retry: (() => void) | undefined;
    subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
    snapshot = () => this.version;
    private changed() { this.version++; for (const listener of this.listeners) listener(); }

    scope(where: Where): void {
        if (this.where !== undefined && same(where, this.where)) return;
        this.generation++;
        this.where = decode(encode(where));
        this.count = 0; this.pending = false; this.error = undefined; this.retry = undefined;
        this.changed();
    }

    confirm(slice: Slice, where: Where, ids: readonly string[], revision: () => option<string>, held: HeldRows | undefined): void {
        if (!same(slice.read().where, where)) return;
        this.scope(where);
        const generation = ++this.generation;
        const run = () => {
            if (generation !== this.generation || !same(slice.read().where, where)) return;
            this.pending = true; this.error = undefined; this.changed();
            const read = membership(slice, where, ids, revision, held);
            void awaitTracked(() => {
                if (generation !== this.generation || !same(slice.read().where, where)) return some(undefined);
                const included = read();
                if (included.type === "none") return none;
                let count = 0;
                for (const matches of included.value.values()) if (!matches) count++;
                return some(count);
            }).then(count => {
                if (generation !== this.generation || count === undefined || !same(slice.read().where, where)) return;
                this.count = count; this.pending = false; this.retry = undefined; this.changed();
            }, error => {
                if (generation !== this.generation || !same(slice.read().where, where)) return;
                this.pending = false; this.error = error instanceof Error ? error.message : "Could not update the view";
                this.retry = () => { slice.retry(); run(); };
                this.changed();
            });
        };
        run();
    }
}

const notices = new WeakMap<UIStoreInterface, Map<string, SaveNotice>>();
function notice(slice: Slice): SaveNotice {
    const store = getStore();
    let held = notices.get(store);
    if (held === undefined) { held = new Map(); notices.set(store, held); }
    const key = `${slice.key}:${slice.sourceId}`;
    let model = held.get(key);
    if (model === undefined) {
        model = new SaveNotice(); held.set(key, model);
        if (held.size > 64) held.delete(held.keys().next().value!);
    }
    return model;
}

/**
 * Capture exact membership before the mutation, then compare only those
 * primary identities after confirmation. Hidden edits already outside this
 * query do not count as leaving; a newly inserted row outside it does.
 * Changing the query cancels the notice, while Save still includes all drafts.
 * Each check takes the rows the session holds at the revision it checks —
 * what the request began from, and what its confirmation read back — so it
 * reads by its key only an entry they do not hold.
 */
export function prepareRecordSliceSave(slice: Slice | undefined, revision: (() => option<string>) | undefined): Prepare | undefined {
    if (slice === undefined || revision === undefined) return undefined;
    const model = notice(slice);
    return async (targets, began) => {
        const where = decode(encode(slice.read().where));
        if (where.size === 0) return () => {};
        // Deletions already have their own action. New rows outside the query
        // count as leaving; existing hidden drafts were never in this view.
        const existing: string[] = [];
        const created: string[] = [];
        for (const [id, target] of targets) {
            if (target.after.type === "none") continue;
            (target.before.type === "none" ? created : existing).push(id);
        }
        const read = membership(slice, where, existing, revision, began);
        const candidates = await awaitTracked(() => {
            if (!same(slice.read().where, where)) return some<string[]>([]);
            const included = read();
            return included.type === "none" ? none : some([...created, ...existing.filter(id => included.value.get(id))]);
        });
        return (confirmed) => model.confirm(slice, where, candidates, revision, confirmed);
    };
}

/**
 * A Save's notice in a builder's footer rail (#1344): the rows it moved out of the view, the view read again, or the
 * read failing with its Retry — in the footer's voice, the loading line's (`builderFooterLine`'s `notice`), its Retry
 * the line's link. A rail sets no voice of its own, so the notice brings its own.
 */
export function RecordSliceSaveNotice({ slice, singular = "row", plural = "rows" }: {
    slice: Slice; singular?: string; plural?: string;
}) {
    const styles: Record<string, SystemStyleObject> = useSlotStyles("builderFooterLine");
    const model = useMemo(() => notice(slice), [slice]);
    useSyncExternalStore(model.subscribe, model.snapshot, model.snapshot);
    const read = useCallback(() => slice.read().where, [slice]);
    const { result } = useTrackedEvaluation(read);
    useLayoutEffect(() => { if (result.ok) model.scope(result.value); }, [model, result]);
    if (!result.ok || model.where === undefined || !same(result.value, model.where)) return null;
    if (model.error !== undefined) {
        const retry = model.retry;
        return <Box as="span" css={styles.notice} role="status" data-record-save-notice="error" data-failed="" data-footer-live="">
            Saved; view update failed
            <Box as="span" css={styles.sep} aria-hidden="true">·</Box>
            <chakra.button type="button" css={styles.link} onClick={(event: MouseEvent) => { event.stopPropagation(); retry?.(); }}>
                {loadingMessages.retry()}
            </chakra.button>
        </Box>;
    }
    if (model.pending) return <Box as="span" css={styles.notice} role="status" data-record-save-notice="pending" data-footer-live="">Updating view…</Box>;
    return model.count === 0 ? null : <Box as="span" css={styles.notice} role="status" data-record-save-notice="" data-footer-live="">
        {model.count} {model.count === 1 ? singular : plural} left this view
    </Box>;
}
