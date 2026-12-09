/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Composite records & fed loads in the TUI:
 * - Dashboard with fed load steps + e3-rack live placement coexistence,
 *   distinct-step `runProgress` across reactive re-runs, and settling guard
 *   over a prior completed run;
 * - `dataflowGraph` error isolation (never trips OFFLINE) & atomic dispatch;
 * - `recordDescribe` refresh on composite ref-slot / no-op load changes;
 * - `TaskLogChunk.executionId` reset even when the new log is longer;
 * - `/task <record>.<source>` opening `'stdout'`, omitting `Output`, never
 *   polling `.tasks.<record>.<source>.output`, and supporting manual loads;
 * - Composite Record view (`Sources` tab, `⏎` → load logs) and multi-run
 *   Variant primary-key `/find` stepping across disjoint `.erp` & `.own` runs;
 * - Catalogue & completion for fed + manual external load sources.
 */

import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
    DictType, IntegerType, NullType, SortedMap, StringType, StructType, VariantType,
    compareFor, equalFor, none, some, toEastTypeValue, variant,
} from '@elaraai/east';
import { ApiError, DatasetHashMismatchError, type DataflowExecutionState } from '@elaraai/e3-api-client';
import type { RackPlacementRecord } from '@elaraai/e3-cli/internal';
import { fakeRepo, type FakeApi } from '../../api.fake.js';
import { apiCode, isApiCode, treePathOf } from '../../api.js';
import { createDatasetLoader } from '../../data/dataset.js';
import { createFeeds } from '../../data/feeds.js';
import { LOG_CAP, createLogsLoader } from '../../data/logs.js';
import { createRecordsLoader } from '../../data/records.js';
import { complete } from '../../input/completion.js';
import { buildCatalogue } from '../../model/catalogue.js';
import { isExecutionLive, isSettling, isStopping, runProgress } from '../../model/execution.js';
import { UNICODE } from '../../render/glyphs.js';
import { initialState, recordView, taskView } from '../../state/actions.js';
import { reduce } from '../../state/reducer.js';
import { createStore } from '../../state/store.js';
import { KEY, NOW, dashboardView, mountApp, type Mounted } from '../../testing/harness.js';
import { tabStrip, tabStripHits } from '../shell/widgets.js';
import { lineWidth } from '../lines.js';
import { runInputName } from '../widgets/runs.js';
import { parseFindText } from '../widgets/tree.js';

const sameString = equalFor(StringType);

let mounted: Mounted | null = null;
afterEach(() => { mounted?.unmount(); mounted = null; });

const session = {
    kind: 'local' as const,
    label: 'demo-repo',
    repo: 'default',
    apiUrl: 'http://x',
    path: '/x',
    origin: null,
    identity: null,
    stateKey: '/x',
    target: '/x',
};

const settle = async (): Promise<void> => {
    for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve));
};

const OrderKeyType = VariantType({ erp: StringType, own: StringType });
const OrderRowType = StructType({ title: StringType, qty: IntegerType });
const OrderDictType = DictType(OrderKeyType, OrderRowType);

/** Composite workspace: `orders` with fed `erp`, manual `manual_erp`, and mutation `own` sources + downstream `score` task. */
function compositeRepo(): FakeApi {
    const api = fakeRepo();
    api.geometry = true;
    const rows = new SortedMap<unknown, { title: string; qty: bigint }>(
        [
            [variant('erp', 'ALPHA-1'), { title: 'ERP Alpha', qty: 10n }],
            [variant('erp', 'ORD-100'), { title: 'ERP Order 100', qty: 20n }],
            [variant('erp', 'ORD-200'), { title: 'ERP Order 200', qty: 30n }],
            [variant('erp', 'ZETA-9'), { title: 'ERP Zeta', qty: 40n }],
            [variant('own', 'BETA-1'), { title: 'Own Beta', qty: 5n }],
            [variant('own', 'ORD-300'), { title: 'Own Order 300', qty: 15n }],
            [variant('own', 'ORD-400'), { title: 'Own Order 400', qty: 25n }],
        ],
        compareFor(toEastTypeValue(OrderKeyType)),
    );
    api.input('main', { name: 'erp_raw', type: StringType, value: 'csv-data' });
    api.record('main', {
        name: 'orders',
        type: OrderDictType,
        value: rows,
        mutations: [{ name: 'patch', form: 'patch' }],
        indexes: [{
            name: 'by_qty',
            keyType: IntegerType,
            valueType: NullType,
            multi: true,
            entries: (_key, row) => [{ ik: (row as { qty: bigint }).qty, value: null }],
        }],
        sources: [
            { name: 'erp', keyType: toEastTypeValue(StringType), external: true, feed: some(treePathOf('.inputs.erp_raw')), deliveryType: some(toEastTypeValue(StringType)) },
            { name: 'manual_erp', keyType: toEastTypeValue(StringType), external: true, feed: none, deliveryType: some(toEastTypeValue(StringType)) },
            { name: 'own', keyType: toEastTypeValue(StringType), external: false, feed: none, deliveryType: none },
        ],
        commits: [
            {
                hash: 'commit-1',
                parent: none,
                state: 'state-1',
                mutation: '$load:erp',
                actor: 'e3',
                at: new Date(NOW - 60_000),
                delta: none,
            },
        ],
    });
    api.task('main', {
        name: 'orders.erp',
        status: variant('up-to-date', { cached: false }),
        inputs: ['.inputs.erp_raw'],
        dependsOn: [],
        load: { record: 'orders', source: 'erp' },
        logs: { stdout: 'stage 1: loaded 4 rows\nstage 2: spliced erp\n', stderr: '', executionId: 'load-exec-1' },
        executions: [{
            executionId: 'load-exec-1',
            inputsHash: 'aabbccdd11223344',
            startedAt: new Date(NOW - 30_000),
            completedAt: some(new Date(NOW - 28_800)),
            duration: some(1_200n),
            status: variant('success', null),
            exitCode: some(0n),
            reason: none,
            peakBytes: some(32n * 1024n * 1024n),
            inputHashes: ['11223344aabbccdd', '55667788eeff0011'],
        }],
    });
    api.task('main', {
        name: 'score',
        status: variant('in-progress', { pid: some(99n), startedAt: some(new Date(NOW - 8_000)) }),
        inputs: ['.records.orders'],
        dependsOn: [],
        output: { type: IntegerType, value: 42n },
    });
    return api;
}

describe('composite records & fed loads in the TUI', () => {
    test('dashboard coexists fed loads with e3-rack placement and opens fed load on stdout', async () => {
        const api = compositeRepo().local();
        const startedAt = new Date(NOW - 10_000);
        api.workspace('main').execution = {
            id: 'run-rack-load',
            status: 'running',
            startedAt,
            completedAt: null,
            events: [
                variant('start', { task: 'orders.erp', timestamp: new Date(NOW - 10_000) }),
                variant('complete', { task: 'orders.erp', timestamp: new Date(NOW - 9_000), duration: 1_000, peakBytes: none }),
                variant('start', { task: 'score', timestamp: new Date(NOW - 8_000) }),
            ],
        };
        const placement: RackPlacementRecord = {
            runId: 'run-rack-load',
            workspace: 'main',
            owner: { pid: 1n, pidStartTime: 1n, bootId: 'boot' },
            final: false,
            at: new Date(NOW),
            racks: [{
                label: 'rack-a',
                slots: { total: 4n, busy: 1n },
                resources: some({
                    total: { cores: 16n, gpus: 0n, memoryBytes: 32n * 1024n ** 3n },
                    free: { cores: 12n, gpus: 0n, memoryBytes: 24n * 1024n ** 3n },
                }),
            }],
            claimed: 1n,
            tasks: [{
                task: 'score',
                where: variant('rack', { rack: 'rack-a', since: new Date(NOW - 8_000) }),
                units: none,
            }],
            summary: { placed: [], waited: 0n, longestWaitMs: 0n, ranAgain: 0n, transfersRetried: 0n, ranLocally: 0n },
        };
        api.placements['main'] = placement;

        mounted = await mountApp({ api, feeds: true, view: dashboardView() });
        await mounted.waitFor(() => mounted!.frame().includes('→ .records.orders') && mounted!.frame().includes('rack-a'));
        const lines = mounted.lines();
        assert.match(lines[0]!, /◔ RUNNING 1\/2 /);
        assert.ok(lines.some(l => /EXECUTION\s+◔ RUNNING · started 10s ago · 1 of 2 steps/.test(l)), mounted.frame());
        assert.ok(lines.some(l => /RACK\s+rack-a 12 of 16 cores free · 1 claimed/.test(l)), mounted.frame());
        assert.ok(lines.some(l => /orders\.erp\s+● up-to-date\s+—\s+erp_raw\s+→ \.records\.orders\s+— · 1\.0s/.test(l)), mounted.frame());
        assert.ok(lines.some(l => /score\s+◔ in-progress\s+—.*rack-a/.test(l)), mounted.frame());

        // First selectable row in TASKS is orders.erp; Enter opens it directly on Stdout (never Output).
        await mounted.press(KEY.enter);
        await mounted.waitFor(() => mounted!.frame().includes('stage 1: loaded 4 rows'));
        const view = mounted.store.getState().view;
        assert.equal(view.kind, 'task');
        if (view.kind === 'task') {
            assert.equal(view.task, 'orders.erp');
            assert.equal(view.tab, 'stdout');
        }
        assert.match(mounted.lines()[2]!, /^ orders\.erp   ▌1 Stdout▐  2 Stderr   3 Runs\s+LOAD · ● UP-TO-DATE/);
        assert.match(mounted.lines()[3]!, /^ \.records\.orders · source erp · String key · feed \.inputs\.erp_raw$/);
        assert.ok(!api.calls.some(c => c.includes('.tasks.orders.erp.output')), `must never poll nonexistent output: ${api.calls.join(', ')}`);
    });

    test('reactive re-run distinct-step runProgress never over-counts and settling guard hides prior run', async () => {
        const api = compositeRepo();
        const oldAt = new Date(NOW - 120_000);
        // Reactive re-run: orders.erp completed twice and started a third time; score completed twice.
        const reactiveEvents = [
            variant('start', { task: 'orders.erp', timestamp: new Date(NOW - 10_000) }),
            variant('complete', { task: 'orders.erp', timestamp: new Date(NOW - 9_000), duration: 1_000, peakBytes: none }),
            variant('start', { task: 'score', timestamp: new Date(NOW - 8_000) }),
            variant('complete', { task: 'score', timestamp: new Date(NOW - 7_000), duration: 1_000, peakBytes: none }),
            variant('start', { task: 'orders.erp', timestamp: new Date(NOW - 6_000) }),
            variant('complete', { task: 'orders.erp', timestamp: new Date(NOW - 5_000), duration: 1_000, peakBytes: none }),
            variant('start', { task: 'score', timestamp: new Date(NOW - 4_000) }),
            variant('complete', { task: 'score', timestamp: new Date(NOW - 3_000), duration: 1_000, peakBytes: none }),
        ];
        const runningState: DataflowExecutionState = {
            runId: 'run-reactive',
            status: variant('running', null),
            startedAt: oldAt,
            completedAt: none,
            events: reactiveEvents,
            lastSeq: BigInt(reactiveEvents.length),
            nextSeq: BigInt(reactiveEvents.length),
            summary: none,
            budget: none,
            waiting: [],
            splits: [],
            loops: [],
        };
        const execData = {
            state: runningState,
            events: reactiveEvents,
            startedAt: oldAt,
            settling: false,
            stopping: false,
        };
        assert.deepEqual(runProgress(execData, 2), { done: 2, total: 2 }, 'two distinct steps ended despite four completions');
        assert.deepEqual(runProgress(execData, 0), { done: 0, total: 0 }, 'zero total never produces N/0');
        assert.deepEqual(
            runProgress({ ...execData, events: [...reactiveEvents, variant('start', { task: 'orders.erp', timestamp: new Date(NOW - 1_000) })] }, 2),
            { done: 1, total: 2 },
            'step re-entering start drops distinct done back to 1',
        );
        // Server-reported `stopping` status is live & stopping even when local flag is false.
        const serverStopping = { ...execData, state: { ...runningState, status: variant('stopping', null) } };
        assert.equal(isStopping(serverStopping), true);
        assert.equal(isExecutionLive(serverStopping), true);

        // Settling over a previous completed run must show STARTING and 0/2, never stale 2/2 or old run stats.
        api.workspace('main').execution = {
            id: 'old-run',
            status: 'completed',
            startedAt: oldAt,
            completedAt: new Date(NOW - 110_000),
            events: [
                variant('complete', { task: 'orders.erp', timestamp: oldAt, duration: 500, peakBytes: none }),
                variant('complete', { task: 'score', timestamp: oldAt, duration: 500, peakBytes: none }),
            ],
        };
        mounted = await mountApp({ api, feeds: true, view: dashboardView() });
        await mounted.waitFor(() => mounted!.frame().includes('COMPLETED'));
        await mounted.dispatch({ type: 'data/executionFlag', ws: 'main', settling: true });
        assert.equal(isSettling(mounted.store.getState().data.execution['main']), true);
        assert.match(mounted.lines()[0]!, /◔ RUNNING 0\/2 /);
        assert.ok(mounted.lines().some(l => /^ EXECUTION\s+◔ STARTING · /.test(l)), mounted.frame());
        assert.ok(!mounted.lines().some(l => /started 2m ago/.test(l)), 'must not show prior run age while settling');

        // Pressing /stop while still settling keeps the settling guard (never bleeds old-run stats) and shows STOPPING.
        await mounted.dispatch({ type: 'data/executionFlag', ws: 'main', stopping: true });
        assert.equal(isSettling(mounted.store.getState().data.execution['main']), true);
        assert.ok(mounted.lines().some(l => /^ EXECUTION\s+■ STOPPING · /.test(l)), mounted.frame());
        assert.ok(!mounted.lines().some(l => /started 2m ago/.test(l)), 'stopping during settling must not bleed prior run');

        // A fast completed run with a different runId in the same millisecond clears settling.
        const cleared = reduce(mounted.store.getState(), {
            type: 'data/execution',
            ws: 'main',
            state: { ...runningState, runId: 'fast-run-same-ms', status: variant('completed', null), startedAt: oldAt },
            events: [],
            startedAt: oldAt,
        });
        assert.equal(cleared.data.execution['main']?.settling, false);
    });

    test('dataflowGraph error isolation keeps connection CONNECTED and dispatches tasks + graph atomically', async () => {
        const api = compositeRepo();
        const logs: string[] = [];
        const store = createStore(initialState({ columns: 120, rows: 36 }, '/x'));
        store.dispatch({ type: 'session', session });
        store.dispatch({ type: 'view/root', view: dashboardView() });

        // Track store updates to verify taskList and graph arrive together in one dispatch.
        let sawPartial = false;
        const unsub = store.subscribe(() => {
            const d = store.getState().data;
            if (d.taskList['main'] !== undefined && d.graph['main'] === undefined) sawPartial = true;
        });
        const feeds = createFeeds({ store, api: () => api, log: line => logs.push(line) });
        feeds.start();
        await settle();
        unsub();
        assert.equal(sawPartial, false, 'taskList and graph dispatch atomically');
        assert.equal(store.getState().data.graph['main']?.tasks.some(t => sameString(t.name, 'orders.erp') && t.load.type === 'some'), true);
        assert.equal(store.getState().connection.kind, 'connected');

        // Now fail dataflowGraph: connection stays CONNECTED and poller logs the isolated failure.
        api.dataflowGraph = async () => { throw new ApiError('internal', { message: 'graph endpoint down' }); };
        feeds.fire('taskList:main');
        await settle();
        assert.equal(store.getState().connection.kind, 'connected', 'isolated dataflowGraph failure must never mark TUI offline');
        assert.equal(store.getState().data.graph['main'], null);
        assert.ok(logs.some(l => l.includes('dataflowGraph main failed')), logs.join('\n'));
        feeds.stop();
    });

    test('recordDescribe refreshes when a composite record ref slot advances with identical value hash', async () => {
        const api = compositeRepo();
        const store = createStore(initialState({ columns: 120, rows: 36 }, '/x'));
        store.dispatch({ type: 'session', session });
        store.dispatch({ type: 'data/datasets', ws: 'main', entries: await api.datasetList('main') });
        store.dispatch({ type: 'data/status', ws: 'main', result: await api.workspaceStatus('main'), at: NOW });
        const loader = createRecordsLoader({ store, api: () => api });

        await loader.tick('main');
        const describesAfterFirst = api.calls.filter(c => c === 'recordDescribe main.orders').length;
        assert.equal(describesAfterFirst, 1);
        assert.equal(store.getState().data.records['main']?.['orders']?.head?.hash, 'commit-1');

        // Idle background composite record (not viewed): makes ZERO recordHistory / recordDescribe calls.
        const historyBeforeIdle = api.calls.filter(c => c.startsWith('recordHistory main.orders')).length;
        await loader.tick('main');
        assert.equal(api.calls.filter(c => c === 'recordDescribe main.orders').length, 1);
        assert.equal(api.calls.filter(c => c.startsWith('recordHistory main.orders')).length, historyBeforeIdle, 'idle background composite record must not poll recordHistory');

        // When viewing the composite record, a no-op manual load advancing commit head refreshes recordDescribe.
        store.dispatch({ type: 'view/root', view: recordView('main', 'orders') });
        const rec = api.workspace('main').records!.find(r => sameString(r.name, 'orders'))!;
        rec.commits = [
            { hash: 'commit-2', parent: some('commit-1'), state: 'state-1', mutation: '$load:manual_erp', actor: 'alice', at: new Date(NOW), delta: none },
            ...rec.commits!,
        ];
        await loader.tick('main');
        assert.equal(api.calls.filter(c => c === 'recordDescribe main.orders').length, 2, 'ref-slot commit head advance refreshes recordDescribe');
        assert.equal(store.getState().data.records['main']?.['orders']?.head?.hash, 'commit-2');

        // Fed load terminal status change also triggers refresh even when dataset hash is unchanged and on dashboard.
        store.dispatch({ type: 'view/root', view: dashboardView() });
        const loadTask = api.workspace('main').tasks.find(t => sameString(t.name, 'orders.erp'))!;
        loadTask.status = variant('up-to-date', { cached: true });
        store.dispatch({ type: 'data/status', ws: 'main', result: await api.workspaceStatus('main'), at: NOW + 1_000 });
        await loader.tick('main');
        assert.equal(api.calls.filter(c => c === 'recordDescribe main.orders').length, 3, 'fed load status change refreshes recordDescribe');
    });

    test('logs loader resets on TaskLogChunk.executionId change even when longer, capped, or after execution_not_found', async () => {
        const api = compositeRepo();
        const task = api.workspace('main').tasks.find(t => sameString(t.name, 'orders.erp'))!;
        task.logs = { stdout: 'run 1 short\n', executionId: 'exec-1' };
        const store = createStore(initialState({ columns: 120, rows: 36 }, '/x'));
        store.dispatch({ type: 'session', session });
        const loader = createLogsLoader({ store, api: () => api });

        await loader.tick('main', 'orders.erp', 'stdout');
        assert.equal(store.getState().data.logs['main']?.['orders.erp']?.stdout?.text, 'run 1 short\n');
        assert.equal(store.getState().data.logs['main']?.['orders.erp']?.stdout?.executionId, 'exec-1');

        // New run has a DIFFERENT executionId and a LONGER stdout than run 1.
        task.logs = { stdout: 'run 2 is much longer than run 1\n', executionId: 'exec-2' };
        await loader.tick('main', 'orders.erp', 'stdout');
        const next = store.getState().data.logs['main']?.['orders.erp']?.stdout;
        assert.ok(next);
        assert.equal(next.executionId, 'exec-2');
        assert.equal(next.text, 'run 2 is much longer than run 1\n');
        assert.equal(next.offset, Buffer.byteLength('run 2 is much longer than run 1\n'));

        // A capped stream (hit LOG_CAP) probes metadata and resets when a new executionId arrives.
        store.dispatch({
            type: 'data/logs',
            ws: 'main',
            task: 'orders.erp',
            stream: 'stdout',
            logs: { text: 'capped\n', offset: LOG_CAP, totalSize: LOG_CAP, complete: false, capped: true, error: null, executionId: 'exec-2' },
        });
        task.logs = { stdout: 'fresh run 3\n', executionId: 'exec-3' };
        await loader.tick('main', 'orders.erp', 'stdout');
        const uncapped = store.getState().data.logs['main']?.['orders.erp']?.stdout;
        assert.equal(uncapped?.capped, false);
        assert.equal(uncapped?.executionId, 'exec-3');
        assert.equal(uncapped?.text, 'fresh run 3\n');

        // execution_not_found clears stale text & does not loop dispatches.
        const origTaskLogs = api.taskLogs.bind(api);
        api.taskLogs = async () => { throw new ApiError('execution_not_found', { task: 'orders.erp' }); };
        await loader.tick('main', 'orders.erp', 'stdout');
        const cleared = store.getState().data.logs['main']?.['orders.erp']?.stdout;
        assert.equal(cleared?.text, '');
        assert.equal(cleared?.totalSize, 0);
        assert.equal(cleared?.executionId, null);
        assert.equal(cleared?.error, 'no run yet');
        let dispatches = 0;
        const unsub = store.subscribe(() => { dispatches += 1; });
        await loader.tick('main', 'orders.erp', 'stdout');
        unsub();
        assert.equal(dispatches, 0, 'repeated execution_not_found must not re-dispatch');
        api.taskLogs = origTaskLogs;
    });

    test('composite record view: Sources tab, Variant multi-run /find across erp and own, secondary index /find, and manual load view', async () => {
        const api = compositeRepo();
        mounted = await mountApp({ api, feeds: true, view: recordView('main', 'orders') });
        await mounted.waitFor(() => /3 Sources/.test(mounted!.lines()[2] ?? '') && /ALPHA-1/.test(mounted!.frame()));
        assert.match(mounted.lines()[2]!, /^ orders   ▌1 State▐  2 History   3 Sources\s+RECORD · 7 rows · 3 sources · 1 mutation · 1 index$/);

        // Bare-text /find ORD- fans out across both erp (rows 1..2) and own (rows 5..6) -> 4 matches in 2 disjoint runs.
        await mounted.type('/find ORD-');
        await mounted.press(KEY.enter);
        await mounted.waitFor(() => /prefix · 4 matches in 2 runs from row 2/.test(mounted!.lines()[33] ?? ''));
        const view = mounted.store.getState().view;
        const match = view.kind === 'record' ? view.tree.match : null;
        assert.deepEqual(match?.runs, [{ row: 1, count: 2 }, { row: 5, count: 2 }]);
        // Step with n through row 1 (ORD-100) -> row 2 (ORD-200) -> row 5 (ORD-300) -> row 6 (ORD-400) -> wrap to ORD-100 and back with N to ORD-400.
        assert.ok(mounted.lines().some(l => /^▌.*ORD-100/.test(l)), mounted.frame());
        await mounted.press('n');
        assert.ok(mounted.lines().some(l => /^▌.*ORD-200/.test(l)), mounted.frame());
        await mounted.press('n');
        assert.ok(mounted.lines().some(l => /^▌.*ORD-300/.test(l)), mounted.frame());
        await mounted.press('n');
        assert.ok(mounted.lines().some(l => /^▌.*ORD-400/.test(l)), mounted.frame());
        await mounted.press('n');
        assert.ok(mounted.lines().some(l => /^▌.*ORD-100/.test(l)), 'n wraps across disjoint runs');
        await mounted.press('N');
        assert.ok(mounted.lines().some(l => /^▌.*ORD-400/.test(l)), 'N wraps back to last run');
        await mounted.press(KEY.escape);

        // tabStripHits aligns exactly with tabStrip geometry (clicking 3 Sources opens Sources, not History).
        const labels = ['State', 'History', 'Sources'];
        const hits = tabStripHits('orders', labels, UNICODE);
        const stripWidth = lineWidth(tabStrip('orders', labels, 0, UNICODE));
        assert.equal(hits[2]!.x1, stripWidth);

        // Switch to 3 Sources tab: erp (fed), manual_erp (manual), own (mutations).
        await mounted.press('3');
        await mounted.waitFor(() => /SOURCE\s+KEY\s+MODE\s+FEED \/ LOAD/.test(mounted!.frame()));
        assert.ok(mounted.frame().includes('fed load') && mounted.frame().includes('manual load') && mounted.frame().includes('mutations'), mounted.frame());
        // Select manual_erp (row 1) and press Enter -> opens manual load on Stdout with no Output tab.
        await mounted.press('j');
        await mounted.press(KEY.enter);
        await mounted.waitFor(() => /manual load/.test(mounted!.lines()[3] ?? ''));
        assert.match(mounted.lines()[2]!, /^ orders\.manual_erp   ▌1 Stdout▐  2 Stderr   3 Runs\s+LOAD · manual load/);
        assert.match(mounted.lines()[3]!, /^ \.records\.orders · source manual_erp · String key · manual load$/);
        assert.ok(!api.calls.some(c => c.includes('.tasks.orders.manual_erp.output')));

        // Back to Sources tab, move to own (row 2), Enter toasts refusal.
        await mounted.press(KEY.escape);
        await mounted.press('j');
        await mounted.press(KEY.enter);
        assert.match(mounted.lines()[33]!, /source own is written by mutations, not a load/);
    });

    test('view/pop & tab normalization prevent blank load screens and phantom Sources tabs; /logs completion submits picked load', async () => {
        const api = compositeRepo();
        // Start with taskView('main', 'orders.erp', 'output') before graph/status arrive.
        mounted = await mountApp({ api, feeds: true, view: taskView('main', 'orders.erp', 'output') });
        await mounted.waitFor(() => {
            const v = mounted!.store.getState().view;
            return v.kind === 'task' && v.tab === 'stdout';
        });
        await mounted.waitFor(() => mounted!.store.getState().data.records['main']?.['orders']?.signature !== null);

        // Expanding a load run's inputs falls back cleanly to #1, #2 when taskGet returns empty TreePaths.
        await mounted.press('3');
        await mounted.waitFor(() => /aabb…44/.test(mounted!.frame()));
        await mounted.press(KEY.enter);
        assert.ok(mounted.frame().includes('#1 1122…, #2 5566…'), mounted.frame());

        // view/pop normalizes a stale 'output' load task popped from history (never leaves a blank screen).
        const popped = reduce(
            { ...mounted.store.getState(), history: [taskView('main', 'orders.erp', 'output')], view: { kind: 'help', tab: 'task' } },
            { type: 'view/pop' },
        );
        assert.equal(popped.view.kind, 'task');
        if (popped.view.kind === 'task') assert.equal(popped.view.tab, 'stdout');

        // task/tab attempting 'output' on a load task stays normalized to 'stdout'.
        const stayed = reduce(popped, { type: 'task/tab', tab: 'output' });
        if (stayed.view.kind === 'task') assert.equal(stayed.view.tab, 'stdout');

        const catalogue = buildCatalogue(mounted.store.getState(), UNICODE);
        const taskItems = catalogue.items.filter(i => i.kind === 'task').map(i => i.name);
        assert.ok(taskItems.includes('orders.erp'), `fed load in catalogue: ${taskItems.join(', ')}`);
        assert.ok(taskItems.includes('orders.manual_erp'), `manual load in catalogue: ${taskItems.join(', ')}`);
        assert.ok(!taskItems.includes('orders.own'), 'mutation source must not appear as a load task');

        const taskCompletions = complete('/task orders.', catalogue).map(c => c.insert);
        assert.deepEqual(taskCompletions.sort(), ['/task orders.erp', '/task orders.manual_erp']);
        const logsCompletions = complete('/logs orders.', catalogue).map(c => c.insert);
        assert.deepEqual(logsCompletions.sort(), ['/logs orders.erp', '/logs orders.manual_erp']);

        // Pressing Enter on `/logs orders.` executes the picked completion (`/logs orders.erp`), not literal `orders.`.
        await mounted.type('/logs orders.');
        await mounted.press(KEY.enter);
        await mounted.waitFor(() => {
            const v = mounted!.store.getState().view;
            return v.kind === 'task' && sameString(v.task, 'orders.erp') && v.tab === 'stdout';
        });
    });

    test('apiCode recognizes DatasetHashMismatchError; findKey recovers from mismatch and fans out paged, inline & index queries', async () => {
        const api = compositeRepo();
        // Give two rows the same qty (20n) so exact secondary index search verifies count > 1.
        const ordersRows = new SortedMap<unknown, { title: string; qty: bigint }>(
            [
                [variant('erp', 'ALPHA-1'), { title: 'ERP Alpha', qty: 20n }],
                [variant('erp', 'ORD-100'), { title: 'ERP Order 100', qty: 20n }],
                [variant('erp', 'ORD-200'), { title: 'ERP Order 200', qty: 30n }],
                [variant('erp', 'ZETA-9'), { title: 'ERP Zeta', qty: 40n }],
                [variant('own', 'ORD-300'), { title: 'Own Order 300', qty: 15n }],
            ],
            compareFor(toEastTypeValue(OrderKeyType)),
        );
        api.store('main', '.records.orders', OrderDictType, ordersRows);
        const store = createStore(initialState({ columns: 120, rows: 36 }, '/x'));
        store.dispatch({ type: 'session', session });
        const loader = createDatasetLoader({ store, api: () => api });
        await loader.tick('main', '.records.orders');

        // DatasetHashMismatchError is recognized by apiCode / isApiCode.
        const mismatch = new DatasetHashMismatchError('stale', 'newhash');
        assert.equal(apiCode(mismatch), 'dataset_hash_mismatch');
        assert.equal(isApiCode(mismatch, 'dataset_hash_mismatch'), true);

        // Direct unexpanded bare prefix on FakeApi mirrors server refusal.
        await assert.rejects(
            () => api.datasetFindKey('main', treePathOf('.records.orders'), { prefix: 'ORD-' }),
            (err: unknown) => err instanceof ApiError && err.code === 'bad_request',
        );

        // Secondary index exact search returns all matching rows (count === 2), not 1.
        const byQty = await api.datasetFindKey('main', treePathOf('.records.orders'), { key: '20', index: 'by_qty' });
        assert.equal(byQty.found, true);
        assert.equal(byQty.count, 2);

        // Loader expands via expandKeyQueries and merges disjoint runs, AND recovers from mid-search hash mismatch!
        const updatedRows = new SortedMap<unknown, { title: string; qty: bigint }>(
            [
                ...ordersRows.entries(),
                [variant('own', 'ORD-400'), { title: 'Own Order 400', qty: 25n }],
            ],
            compareFor(toEastTypeValue(OrderKeyType)),
        );
        // Mutate the server store without ticking the client loader first -> client holds stale hash pin!
        api.store('main', '.records.orders', OrderDictType, updatedRows);
        const recovered = await loader.findKey('main', '.records.orders', { prefix: 'ORD-' });
        assert.deepEqual(recovered, { found: true, row: 1, count: 4, runs: [{ row: 1, count: 2 }, { row: 4, count: 2 }] });

        // Inline Variant fan-out (match + miss) mirrors paged behavior.
        const inlineData = store.getState().data.dataset['main']?.['.records.orders'];
        assert.ok(inlineData);
        store.dispatch({
            type: 'data/dataset',
            ws: 'main',
            path: '.inputs.inline_orders',
            data: { ...inlineData, mode: { kind: 'inline', root: variant('dict', { entries: [], editable: false }), value: updatedRows } },
        });
        const inlineHit = await loader.findKey('main', '.inputs.inline_orders', { prefix: 'ORD-' });
        assert.deepEqual(inlineHit, { found: true, row: 1, count: 4, runs: [{ row: 1, count: 2 }, { row: 4, count: 2 }] });
        const inlineMiss = await loader.findKey('main', '.inputs.inline_orders', { prefix: 'NOPE-' });
        assert.equal(inlineMiss.found, false);

        // Struct-case Variant pipe shorthand preserves `|` inside quoted strings and skips range expressions.
        const structVariant = toEastTypeValue(VariantType({
            erp: StructType({ region: StringType, id: StringType }),
            own: StringType,
        }));
        assert.deepEqual(
            parseFindText(structVariant, 'erp:"AU|NZ"|ORD-'),
            { kind: 'query', query: { fields: ['"erp"', '"AU|NZ"'], prefix: 'ORD-' } },
        );
        const rangeParsed = parseFindText(structVariant, '.erp (region="AU", id="1")...own "A|B"');
        assert.equal(rangeParsed.kind, 'query');
        if (rangeParsed.kind === 'query') {
            assert.ok('from' in rangeParsed.query && Array.isArray(rangeParsed.query.to) && rangeParsed.query.to.some(x => x.includes('A|B')));
        }

        // runInputName handles source-only, index+source, and empty load paths cleanly.
        assert.equal(
            runInputName({ path: treePathOf('.records.orders'), index: none, source: some('erp') }),
            'erp of .records.orders',
        );
        assert.equal(
            runInputName({ path: treePathOf('.records.orders'), index: some('by_status'), source: some('erp') }),
            'by_status[erp] of .records.orders',
        );
        assert.equal(
            runInputName({ path: [], index: none, source: none }),
            '',
        );
    });
});
