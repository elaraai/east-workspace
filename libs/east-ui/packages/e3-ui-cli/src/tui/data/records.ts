/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Records — what the RECORDS table and the record view know of a
 * workspace's records. `tick` follows the dataset list: for each record
 * whose state moved since it was read, or whose package was redeployed, its
 * signature (its mutations and indexes), its rows (the status geometry) and
 * its newest commit, so a poll that finds nothing moved asks for nothing.
 * `history` reads a record's commits a page at a time, newest first, for
 * the History tab: the newest page on every poll, joined to the older pages
 * already read, and the page after those when the view asks for more.
 *
 * @packageDocumentation
 */

import { StringType, equalFor } from '@elaraai/east';
import type { DatasetStatusDetail, ListEntry, RecordCommitInfo, RecordHistoryResult, RecordSignature } from '@elaraai/e3-api-client';
import { describeError, treePathOf, type Api } from '../api.js';
import { latestPerTask } from '../model/execution.js';
import type { RecordData, TuiState } from '../state/actions.js';
import type { Store } from '../state/store.js';

const sameString = equalFor(StringType);

function sameNullableString(a: string | null | undefined, b: string | null | undefined): boolean {
    if (a == null || b == null) return a == null && b == null;
    return sameString(a, b);
}

/**
 * Fingerprint of terminal fed load states and completed/cached execution events
 * targeting `.records.<name>`, so a load step finishing with the same merged
 * value hash (a no-op or ref-slot-only load) triggers a record refresh without
 * churning RPCs on non-committing `ready -> in-progress -> failed` transitions.
 */
function loadStampOf(state: TuiState, ws: string, name: string): string {
    const target = `.records.${name}`;
    const tasks = state.data.status[ws]?.result.tasks ?? [];
    const loads = tasks.filter(t => sameString(t.output, target));
    if (loads.length === 0) return '';
    const execution = state.data.execution[ws];
    const runId = execution?.state?.runId ?? '';
    const latest = new Map(latestPerTask(execution?.events ?? []).map(e => [e.value.task, e] as const));
    return loads.map(t => {
        const s = t.status;
        const st = s.type === 'up-to-date' ? `${s.type}:${s.value.cached}` : '';
        const ev = latest.get(t.name);
        const evPart = ev !== undefined && (ev.type === 'complete' || ev.type === 'cached')
            ? `${runId}:${ev.type}:${ev.value.timestamp.getTime()}`
            : '';
        return `${t.name}=${st}|${evPart}`;
    }).join(';');
}

/** Commits a history page holds. */
export const HISTORY_PAGE = 100;

/** What the loader needs. */
export interface RecordsLoaderDeps {
    store: Store;
    api: () => Api | null;
    log?: ((line: string) => void) | undefined;
}

/** The records loader. */
export interface RecordsLoader {
    /** Reads what moved of a workspace's records: each one's signature, rows and newest commit. */
    tick(ws: string, signal?: AbortSignal, force?: boolean): Promise<void>;
    /** Reads a record's newest commits, or with `more` the page after those read. */
    history(ws: string, name: string, more?: boolean): Promise<void>;
    /** Drops cached package/load fingerprints and invalidates any in-flight reads. */
    reset(): void;
}

/**
 * The records of a workspace's dataset list, with their state hashes.
 *
 * @param entries - The dataset list
 * @returns Each record's name and hash (null while it holds no state), in list order
 */
export function recordEntries(entries: readonly ListEntry[]): { name: string; hash: string | null }[] {
    const out: { name: string; hash: string | null }[] = [];
    for (const entry of entries) {
        if (entry.type !== 'dataset') continue;
        const path = entry.value.path.replace(/^\./, '');
        if (!path.startsWith('records.')) continue;
        out.push({ name: path.slice('records.'.length), hash: entry.value.hash.type === 'some' ? entry.value.hash.value : null });
    }
    return out;
}

/**
 * Creates the loader.
 *
 * @param deps - The store and the API accessor
 * @returns The loader
 */
export function createRecordsLoader(deps: RecordsLoaderDeps): RecordsLoader {
    const { store } = deps;
    /** Per record (`ws\nname`): the package and load-step fingerprint it was last read under. */
    const describedUnder = new Map<string, { deployed: string | undefined; loadStamp: string }>();
    /** Per workspace: monotonic generation so overlapping ticks or resets never clobber newer data. */
    const tickGen = new Map<string, number>();
    let resetGen = 0;
    const current = (ws: string, name: string): RecordData | undefined => store.getState().data.records[ws]?.[name];
    const put = (ws: string, name: string, data: RecordData): void => store.dispatch({ type: 'data/record', ws, name, data });

    return {
        async tick(ws, signal, force = false) {
            const api = deps.api();
            if (api === null || signal?.aborted === true) return;
            const gen = (tickGen.get(ws) ?? 0) + 1;
            tickGen.set(ws, gen);
            const myReset = resetGen;
            const stale = (): boolean => signal?.aborted === true || deps.api() !== api || resetGen !== myReset || tickGen.get(ws) !== gen;
            const state = store.getState();
            // A redeploy can change a record's mutations or sources without
            // touching its state, so a signature read under one package is read
            // again under another. One read before the deployed state was known
            // is taken as read under the package it turns out to be.
            const deployed = state.data.workspaceState[ws]?.packageHash;
            for (const { name, hash } of recordEntries(state.data.datasets[ws] ?? [])) {
                if (stale()) return;
                const known = current(ws, name);
                const key = `${ws}\n${name}`;
                const prev = describedUnder.get(key);
                const stamp = loadStampOf(state, ws, name);
                const redeployed = deployed !== undefined && prev?.deployed !== undefined && !sameString(prev.deployed, deployed);
                const loadMoved = prev !== undefined && prev.loadStamp !== '' && stamp !== '' && !sameString(prev.loadStamp, stamp);
                if (!force && prev !== undefined && known !== undefined && sameNullableString(known.hash, hash) && known.signature !== null && !redeployed && !loadMoved) {
                    if (prev.deployed === undefined || (prev.loadStamp === '' && stamp !== '')) {
                        describedUnder.set(key, { deployed, loadStamp: stamp });
                    }
                    // A non-composite record's ref slot cannot move without
                    // moving its state hash or package. For a composite record,
                    // only probe the head commit when the user is viewing it so
                    // idle background records never hammer recordHistory every 5s.
                    const viewing = state.view.kind === 'record' && sameString(state.view.ws, ws) && sameString(state.view.name, name);
                    if (known.signature.sources.length === 0 || !viewing) continue;
                    try {
                        const newest = await api.recordHistory(ws, name, { limit: 1 });
                        if (stale()) return;
                        const headHash = newest.commits[0]?.hash ?? null;
                        if (sameNullableString(headHash, known.head?.hash ?? null)) continue;
                        const [signature, status] = await Promise.all([
                            api.recordDescribe(ws, name),
                            api.datasetGetStatus(ws, treePathOf(`.records.${name}`)),
                        ]);
                        if (stale()) return;
                        describedUnder.set(key, { deployed, loadStamp: stamp });
                        const after = current(ws, name);
                        put(ws, name, {
                            hash,
                            signature,
                            rows: status.rows.type === 'some' ? Number(status.rows.value) : null,
                            head: newest.commits[0] ?? null,
                            history: after?.history ?? null,
                            complete: after?.complete ?? false,
                        });
                    } catch (err) {
                        if (stale()) return;
                        deps.log?.(`record ${ws}.${name} not read: ${describeError(err)}`);
                    }
                    continue;
                }
                let read: [RecordSignature, DatasetStatusDetail, RecordHistoryResult];
                try {
                    read = await Promise.all([
                        api.recordDescribe(ws, name),
                        api.datasetGetStatus(ws, treePathOf(`.records.${name}`)),
                        api.recordHistory(ws, name, { limit: 1 }),
                    ]);
                } catch (err) {
                    if (stale()) return;
                    // A record that cannot be read now is read again on the next
                    // poll; it never fails the dataset list it follows.
                    deps.log?.(`record ${ws}.${name} not read: ${describeError(err)}`);
                    continue;
                }
                if (stale()) return;
                const [signature, status, newest] = read;
                describedUnder.set(key, { deployed, loadStamp: stamp });
                // The commits the History tab read stay: its next poll joins the
                // newest page to them, or starts again where the chain was rewritten.
                const after = current(ws, name);
                put(ws, name, {
                    hash,
                    signature,
                    rows: status.rows.type === 'some' ? Number(status.rows.value) : null,
                    head: newest.commits[0] ?? null,
                    history: after?.history ?? null,
                    complete: after?.complete ?? false,
                });
            }
        },
        async history(ws, name, more = false) {
            const api = deps.api();
            if (api === null) return;
            const myReset = resetGen;
            // The History tab may read before the dataset list has named the
            // record: its commits come first, the tick fills in the rest.
            const known = current(ws, name) ?? { hash: null, signature: null, rows: null, head: null, history: null, complete: false };
            const held = known.history ?? [];
            if (more) {
                const last = held[held.length - 1];
                if (known.complete || last === undefined || last.parent.type === 'none') return;
                const page = await api.recordHistory(ws, name, { limit: HISTORY_PAGE, from: last.parent.value });
                if (deps.api() !== api || resetGen !== myReset) return;
                const after = current(ws, name);
                // A newer page landed meanwhile: this one follows commits no longer held.
                if (after === undefined || after.history !== known.history) return;
                put(ws, name, { ...after, history: [...held, ...page.commits], complete: complete(page.commits) });
                return;
            }
            const page = await api.recordHistory(ws, name, { limit: HISTORY_PAGE });
            if (deps.api() !== api || resetGen !== myReset) return;
            const after = current(ws, name) ?? known;
            const joined = joinPages(page.commits, after.history ?? []);
            put(ws, name, {
                ...after,
                head: page.commits[0] ?? after.head,
                history: joined,
                // Joined to older pages, the chain ends where they end.
                complete: joined.length === page.commits.length ? complete(page.commits) : after.complete,
            });
        },
        reset() {
            resetGen += 1;
            describedUnder.clear();
            tickGen.clear();
        },
    };
}

/** Whether a page ends the chain: it came back short, or its last commit is a root. */
function complete(page: readonly RecordCommitInfo[]): boolean {
    const last = page[page.length - 1];
    return page.length < HISTORY_PAGE || last === undefined || last.parent.type === 'none';
}

/**
 * The newest page joined to the commits read before: the older ones follow
 * where the page reaches the first of them, and are dropped when it does
 * not — more commits landed than a page holds, or the chain was compacted
 * or rolled back.
 *
 * @param page - The newest page, newest first
 * @param held - The commits read before, newest first
 * @returns The commits, newest first
 */
export function joinPages(page: readonly RecordCommitInfo[], held: readonly RecordCommitInfo[]): RecordCommitInfo[] {
    if (held.length === 0) return [...page];
    const at = page.findIndex(commit => sameString(commit.hash, held[0]!.hash));
    if (at === -1) return [...page];
    return [...page.slice(0, at), ...held];
}
