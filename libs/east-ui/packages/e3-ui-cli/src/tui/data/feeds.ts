/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The feeds — which pollers run is derived from the store (the session and
 * the current view), so a feed runs only while a view that needs it is
 * mounted: `workspaceStatus` 1 s — and what holds the workspace, while its
 * status names a lock or it has nothing deployed yet, as while a first deploy
 * runs — and the execution state 1 s (5 s idle) for
 * the open workspace, `workspaceList` 5 s once a repository is bound,
 * `repoList` 5 s on a bare origin, dataset types 5 s — each record's
 * signature, rows and newest commit read after them when its state moved —
 * task kinds, the deployed state and the budget a run gets (`/run`'s
 * confirmation) 30 s, per-workspace summaries 5 s in the workspaces view,
 * task details once, executions 5 s on the runs tab, the shown log stream
 * 1 s and stderr 5 s on every task tab (the Stderr tab's line count), and a
 * record's newest commits 5 s on its History tab. A local repository's
 * execution feed also reads the placement record a rack run keeps in its
 * files: on every tick of a live run, and once for each run it sees
 * otherwise (again while that run's record is not yet final), and changes
 * the store only when the record read differs from the one held. Each result
 * becomes a `data/*` action; the connection pill is derived from the
 * pollers after every result and failure.
 *
 * @packageDocumentation
 */

import { IntegerType, StringType, equalFor, lessFor } from '@elaraai/east';
import { dataflowEventsRemain, type DataflowEvent, type DataflowExecutionState, type DataflowGraph } from '@elaraai/e3-api-client';
import { RackPlacementRecordType } from '@elaraai/e3-cli/internal';
import type { Api } from '../api.js';
import { describeError, isApiCode } from '../api.js';
import { isExecutionLive } from '../model/execution.js';
import { compareInstants } from '../render/text.js';
import { createDatasetLoader, viewDataset, type DatasetLoader } from './dataset.js';
import { createLogsLoader } from './logs.js';
import { createRecordsLoader, type RecordsLoader } from './records.js';
import { isLogTab, type TuiState } from '../state/actions.js';
import { connectionState, createPoller, type PollClock, type Poller } from '../state/poll.js';
import type { Store } from '../state/store.js';

/** A feed's description: its key, interval, and how it runs. */
interface FeedSpec {
    key: string;
    intervalMs: number;
    run: (signal: AbortSignal) => Promise<void>;
}

/** The running feeds. */
export interface Feeds {
    /** Starts deriving feeds from the store. */
    start(): void;
    /** Stops every poller and the derivation. */
    stop(): void;
    /** Fires every running poller now (`/refresh`, `R`). */
    refresh(): void;
    /** Fires one poller now, by key (`execution:<ws>` after a launch); unknown keys are ignored. */
    fire(key: string): void;
    /** The running pollers (for the connection pill and tests). */
    pollers(): Poller[];
    /** Re-derives the feed set now (after a session change). */
    sync(): void;
    /** The dataset loader behind the value tree (pages, key search, saves). */
    datasets: DatasetLoader;
    /** The records loader behind the RECORDS table and the record view. */
    records: RecordsLoader;
}

/** What {@link createFeeds} needs. */
export interface FeedsDeps {
    store: Store;
    /** The API of the current session (may change when `/repo` rebinds). */
    api: () => Api | null;
    clock?: PollClock | undefined;
    /** A logger for feed failures (the debug log). */
    log?: ((line: string) => void) | undefined;
}

const sameSeq = equalFor(IntegerType);
const seqBefore = lessFor(IntegerType);
const sameId = equalFor(StringType);
const samePlacement = equalFor(RackPlacementRecordType);

/** Whether a poll's cursor is before a run's first event, so the poll read from its first. */
function isFirst(seq: bigint): boolean {
    return sameSeq(seq, 0n);
}

/** Whether a poll answered of the run a cursor was kept for: none is kept before the first poll. */
function sameRun(kept: string | null, polled: string): boolean {
    return kept !== null && sameId(kept, polled);
}

/** The workspace a view is about, if any. */
export function viewWorkspace(state: TuiState): string | null {
    const v = state.view;
    if (v.kind === 'dashboard' || v.kind === 'task' || v.kind === 'input' || v.kind === 'record') return v.ws;
    return null;
}

/**
 * Creates the feed manager.
 *
 * @param deps - The store, the API accessor, timers
 * @returns The feeds (not started)
 */
export function createFeeds(deps: FeedsDeps): Feeds {
    const { store } = deps;
    const running = new Map<string, Poller>();
    let unsubscribe: (() => void) | null = null;
    let lastSignature = '';
    let lastApi: Api | null = null;
    let forceRecords = false;
    /** Each workspace's run as last polled: its id, its events so far, and the cursor past them. */
    const executionCursor = new Map<string, { runId: string | null; events: DataflowEvent[]; nextSeq: bigint }>();
    /** Each workspace's placement record as last read: for which polled run, and whether it was that run's and not yet final. */
    const placementRead = new Map<string, { runId: string; pending: boolean }>();
    const repoStatusRequested = new Set<string>();
    const datasets = createDatasetLoader({ store, api: deps.api, log: deps.log });
    const logs = createLogsLoader({ store, api: deps.api, log: deps.log });
    const records = createRecordsLoader({ store, api: deps.api, log: deps.log });

    /** A repository's counts and its latest deployment (the repositories view's lazy columns). */
    const repoFacts = async (api: Api, name: string): Promise<void> => {
        const status = await api.repoStatus(name);
        store.dispatch({ type: 'data/repoStatus', repo: name, status });
        const bound = api.withRepo(name);
        let latest: { workspace: string; packageName: string; packageVersion: string; deployedAt: Date } | null = null;
        try {
            const workspaces = await bound.workspaceList();
            for (const ws of workspaces) {
                if (!ws.deployed) continue;
                const wsState = await bound.workspaceGet(ws.name);
                if (wsState === null) continue;
                if (latest === null || compareInstants(wsState.deployedAt, latest.deployedAt) > 0) {
                    latest = { workspace: ws.name, packageName: wsState.packageName, packageVersion: wsState.packageVersion, deployedAt: wsState.deployedAt };
                }
            }
        } catch (err) {
            deps.log?.(`repo ${name} facts failed: ${describeError(err)}`);
        }
        store.dispatch({ type: 'data/repoDeploy', repo: name, deploy: latest });
    };

    const dispatchConnection = (): void => {
        store.dispatch({ type: 'connection', connection: connectionState([...running.values()]) });
    };

    const specs = (state: TuiState, api: Api): FeedSpec[] => {
        const out: FeedSpec[] = [];
        const session = state.session;
        if (session === null) return out;
        const view = state.view;
        if (session.kind === 'origin' || view.kind === 'repos') {
            out.push({
                key: 'repos',
                intervalMs: 5_000,
                run: async () => {
                    const names = await api.repoList();
                    store.dispatch({ type: 'data/repos', names });
                    for (const name of names) {
                        if (repoStatusRequested.has(name)) continue;
                        repoStatusRequested.add(name);
                        void repoFacts(api, name)
                            .catch(() => repoStatusRequested.delete(name));
                    }
                },
            });
        }
        if (session.repo === null) return out;
        out.push({
            key: 'workspaces',
            intervalMs: 5_000,
            run: async () => {
                const workspaces = await api.workspaceList();
                store.dispatch({ type: 'data/workspaces', workspaces });
            },
        });
        if (view.kind === 'workspaces') {
            out.push({
                key: 'workspaces:summaries',
                intervalMs: 5_000,
                run: async (signal) => {
                    let workspaces = store.getState().data.workspaces;
                    if (workspaces === null) {
                        workspaces = await api.workspaceList();
                        if (signal.aborted) return;
                        store.dispatch({ type: 'data/workspaces', workspaces });
                    }
                    for (const ws of workspaces.map(w => w.name)) {
                        if (signal.aborted) return;
                        try {
                            const [result, wsState] = await Promise.all([api.workspaceStatus(ws), api.workspaceGet(ws)]);
                            if (signal.aborted) return;
                            store.dispatch({ type: 'data/status', ws, result, at: (deps.clock?.now ?? Date.now)() });
                            store.dispatch({ type: 'data/workspaceState', ws, state: wsState });
                        } catch (err) {
                            if (isApiCode(err, 'workspace_not_deployed')) {
                                store.dispatch({ type: 'data/workspaceState', ws, state: null });
                                continue;
                            }
                            throw err;
                        }
                        // The last run, for the LAST RUN column (never run is not an error): its
                        // state alone, keeping the events a dashboard of the same run gathered.
                        try {
                            const execution = await api.dataflowExecutePoll(ws, { limit: 0 });
                            if (signal.aborted) return;
                            const seen = executionCursor.get(ws);
                            const cursor = seen !== undefined && sameRun(seen.runId, execution.runId)
                                ? seen
                                : { runId: execution.runId, events: [], nextSeq: 0n };
                            executionCursor.set(ws, cursor);
                            store.dispatch({ type: 'data/execution', ws, state: execution, events: [...cursor.events], startedAt: execution.startedAt });
                        } catch (err) {
                            if (!isApiCode(err, 'execution_not_found')) throw err;
                            store.dispatch({ type: 'data/execution', ws, state: null, events: [], startedAt: null });
                        }
                    }
                },
            });
        }
        const ws = viewWorkspace(state);
        if (ws !== null) {
            out.push({
                key: `status:${ws}`,
                intervalMs: 1_000,
                run: async () => {
                    // Nothing deployed when last looked, and no status since: a status
                    // now is a deploy that ended, perhaps between two looks.
                    const seen = store.getState().data;
                    const wasEmpty = seen.workspaceState[ws] === null && seen.status[ws] === undefined;
                    let locked = true;
                    let deployed = false;
                    try {
                        const result = await api.workspaceStatus(ws);
                        store.dispatch({ type: 'data/status', ws, result, at: (deps.clock?.now ?? Date.now)() });
                        locked = result.lock.type === 'some';
                        deployed = true;
                    } catch (err) {
                        // Nothing deployed has no status: not an error, and a first
                        // deploy shows through the lock it holds.
                        if (!isApiCode(err, 'workspace_not_deployed')) {
                            store.dispatch({ type: 'data/statusError', ws, error: describeError(err) });
                            throw err;
                        }
                        store.dispatch({ type: 'data/workspaceState', ws, state: null });
                    }
                    // What holds the workspace, and how far it has got, read only while something may.
                    const lock = locked ? await api.workspaceLock(ws) : null;
                    const held = store.getState().data.lock[ws]?.state.operation.type;
                    const replaced = ((held === 'deployment' || held === 'workspace_copy') && lock === null) || (wasEmpty && deployed);
                    store.dispatch({ type: 'data/lock', ws, lock });
                    // A deploy, or a copy onto the workspace, that has let go has changed what the
                    // title, the tasks and the inputs show: read them now, not on their next turns.
                    if (replaced) {
                        for (const key of ['workspaces', `workspaceState:${ws}`, `taskList:${ws}`, `datasets:${ws}`]) running.get(key)?.fireNow();
                    }
                },
            });
            const execution = state.data.execution[ws];
            const active = isExecutionLive(execution);
            out.push({
                key: `execution:${ws}`,
                intervalMs: active ? 1_000 : 5_000,
                run: async (signal) => {
                    const cursor = executionCursor.get(ws) ?? { runId: null, events: [], nextSeq: 0n };
                    let result: DataflowExecutionState;
                    try {
                        result = await api.dataflowExecutePoll(ws, { since: cursor.nextSeq });
                    } catch (err) {
                        if (signal.aborted) return;
                        if (isApiCode(err, 'execution_not_found')) {
                            executionCursor.set(ws, { runId: null, events: [], nextSeq: 0n });
                            store.dispatch({ type: 'data/execution', ws, state: null, events: [], startedAt: null });
                            return;
                        }
                        throw err;
                    }
                    if (signal.aborted) return;
                    let events = cursor.events;
                    if (!sameRun(cursor.runId, result.runId)) {
                        // A new execution: its events are read from its first, unless the poll did.
                        const fresh = isFirst(cursor.nextSeq) ? result : await api.dataflowExecutePoll(ws, {});
                        if (signal.aborted) return;
                        events = [...fresh.events];
                        result = fresh;
                    } else {
                        events = [...cursor.events, ...result.events];
                    }
                    // A poll is served at most 1,000 events: one that left some is
                    // followed at once, so the run's end shows with all of them. A
                    // poll that moved on to another run, or no further, leaves the
                    // rest to the next turn.
                    while (dataflowEventsRemain(result)) {
                        const more = await api.dataflowExecutePoll(ws, { since: result.nextSeq });
                        if (signal.aborted) return;
                        if (!sameRun(result.runId, more.runId) || !seqBefore(result.nextSeq, more.nextSeq)) break;
                        events = [...events, ...more.events];
                        result = more;
                    }
                    executionCursor.set(ws, { runId: result.runId, events, nextSeq: result.nextSeq });
                    store.dispatch({ type: 'data/execution', ws, state: result, events, startedAt: result.startedAt });
                    // Where a local rack run placed its work, from the record it keeps in the
                    // repository's files: every tick while the run is live, and once for each run
                    // seen otherwise, again while that run's record is not final. A remote
                    // session has no files to read.
                    if (api.rackPlacement !== undefined) {
                        const live = result.status.type === 'running' || result.status.type === 'stopping';
                        const read = placementRead.get(ws);
                        if (live || read === undefined || !sameId(read.runId, result.runId) || read.pending) {
                            const record = await api.rackPlacement(ws);
                            if (signal.aborted) return;
                            placementRead.set(ws, { runId: result.runId, pending: record !== null && !record.final && sameId(record.runId, result.runId) });
                            // The store changes only when the record does: no file, read again, is no change
                            const held = store.getState().data.placement[ws];
                            if (held === undefined || (held === null ? record !== null : record === null || !samePlacement(held, record))) {
                                store.dispatch({ type: 'data/placement', ws, record });
                            }
                        }
                    }
                },
            });
            // A workspace nothing is deployed to has no datasets or tasks to list: not a failure
            // for the connection pill to count, as it is not while a first deploy runs.
            out.push({
                key: `datasets:${ws}`,
                intervalMs: 5_000,
                run: async (signal) => {
                    try {
                        const entries = await api.datasetList(ws);
                        if (signal.aborted) return;
                        store.dispatch({ type: 'data/datasets', ws, entries });
                    } catch (err) {
                        if (signal.aborted || isApiCode(err, 'workspace_not_deployed')) return;
                        throw err;
                    }
                    const force = forceRecords;
                    forceRecords = false;
                    await records.tick(ws, signal, force);
                },
            });
            out.push({
                key: `taskList:${ws}`,
                intervalMs: 30_000,
                run: async (signal) => {
                    try {
                        const tasks = await api.taskList(ws);
                        if (signal.aborted) return;
                        // Isolated: a dataflowGraph failure (e.g. older server or transient error)
                        // must never fail the poller or trip the connection pill; loadOfTask falls
                        // back cleanly to workspaceStatus and recordDescribe.
                        let graph: DataflowGraph | null = null;
                        try {
                            graph = await api.dataflowGraph(ws);
                        } catch (err) {
                            if (signal.aborted) return;
                            deps.log?.(`dataflowGraph ${ws} failed: ${describeError(err)}`);
                        }
                        if (signal.aborted) return;
                        store.dispatch({ type: 'data/taskList', ws, tasks, graph });
                    } catch (err) {
                        if (!signal.aborted && !isApiCode(err, 'workspace_not_deployed')) throw err;
                    }
                },
            });
            out.push({
                key: `workspaceState:${ws}`,
                intervalMs: 30_000,
                run: async () => {
                    const wsState = await api.workspaceGet(ws);
                    store.dispatch({ type: 'data/workspaceState', ws, state: wsState });
                },
            });
            out.push({
                key: `budget:${ws}`,
                intervalMs: 30_000,
                run: async () => {
                    const budget = await api.dataflowBudget(ws);
                    store.dispatch({ type: 'data/budget', ws, budget });
                },
            });
        }
        const shown = viewDataset(state);
        if (shown !== null) {
            out.push({
                key: `dataset:${shown.ws}:${shown.path}`,
                intervalMs: 5_000,
                run: () => datasets.tick(shown.ws, shown.path),
            });
        }
        if (view.kind === 'task') {
            const { task } = view;
            out.push({
                key: `taskDetails:${ws}/${task}`,
                intervalMs: 60_000,
                run: async () => {
                    const details = await api.taskGet(view.ws, task);
                    store.dispatch({ type: 'data/taskDetails', ws: view.ws, task, details });
                },
            });
            // The runs tab lists them; the title line's inputs hash reads the newest on every tab.
            out.push({
                key: `executions:${ws}/${task}`,
                intervalMs: view.tab === 'runs' ? 5_000 : 30_000,
                run: async () => {
                    const executions = await api.taskExecutionList(view.ws, task);
                    store.dispatch({ type: 'data/executions', ws: view.ws, task, executions });
                },
            });
            // The shown stream every second; stderr every five seconds on every tab, so the
            // Stderr tab's line count is there before the tab is visited.
            const logTab = isLogTab(view.tab) ? view.tab : null;
            for (const stream of ['stdout', 'stderr'] as const) {
                if (stream !== logTab && stream === 'stdout') continue;
                out.push({ key: `logs:${ws}/${task}/${stream}`, intervalMs: stream === logTab ? 1_000 : 5_000, run: () => logs.tick(view.ws, task, stream) });
            }
        }
        if (view.kind === 'record' && view.tab === 'history') {
            out.push({ key: `recordHistory:${view.ws}/${view.name}`, intervalMs: 5_000, run: () => records.history(view.ws, view.name) });
        }
        return out;
    };

    const sync = (): void => {
        const state = store.getState();
        const api = deps.api();
        if (api !== lastApi) {
            lastApi = api;
            for (const poller of running.values()) poller.stop();
            running.clear();
            lastSignature = '';
            executionCursor.clear();
            placementRead.clear();
            repoStatusRequested.clear();
            datasets.reset();
            logs.reset();
            records.reset();
        }
        const wanted = api === null ? [] : specs(state, api);
        const signature = wanted.map(s => `${s.key}@${s.intervalMs}`).join('|');
        if (signature === lastSignature) return;
        lastSignature = signature;
        const wantedKeys = new Set(wanted.map(s => s.key));
        for (const [key, poller] of running) {
            if (!wantedKeys.has(key)) {
                poller.stop();
                running.delete(key);
            }
        }
        for (const spec of wanted) {
            const existing = running.get(spec.key);
            if (existing !== undefined) {
                existing.setInterval(spec.intervalMs);
                continue;
            }
            const poller = createPoller<void>({
                key: spec.key,
                intervalMs: spec.intervalMs,
                clock: deps.clock,
                run: spec.run,
                onResult: () => dispatchConnection(),
                onError: (error, failures) => {
                    deps.log?.(`feed ${spec.key} failed (${failures}): ${describeError(error)}`);
                    dispatchConnection();
                },
            });
            running.set(spec.key, poller);
            poller.start();
        }
        dispatchConnection();
    };

    return {
        start() {
            if (unsubscribe !== null) return;
            unsubscribe = store.subscribe(sync);
            sync();
        },
        stop() {
            unsubscribe?.();
            unsubscribe = null;
            for (const poller of running.values()) poller.stop();
            running.clear();
            lastSignature = '';
            executionCursor.clear();
            placementRead.clear();
            repoStatusRequested.clear();
            datasets.reset();
            logs.reset();
            records.reset();
        },
        refresh() {
            forceRecords = true;
            for (const poller of running.values()) poller.fireNow();
        },
        fire(key) {
            running.get(key)?.fireNow();
        },
        pollers: () => [...running.values()],
        sync,
        datasets,
        records,
    };
}
