/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A rack run's dashboard fixture (test-only, left out of the tarball): the
 * store actions of a workspace whose run another terminal runs with a rack,
 * and the placement record that run keeps. The frame specs draw it with and
 * without the record, and `rack-run.main-frames.ts` holds what main's own
 * dashboard draws of it.
 *
 * @packageDocumentation
 */

import { ArrayType, DictType, FloatType, StringType, StructType, none, some, toEastTypeValue, variant } from '@elaraai/east';
import type { RackPlacementRecord } from '@elaraai/e3-cli/internal';
import type { Action } from '../state/actions.js';
import { NOW } from './harness.js';

const MB = 1024 ** 2;
const GB = 1024 ** 3;

/** An instant `msAgo` before the specs' clock. */
const iso = (msAgo: number): Date => new Date(NOW - msAgo);

/** A task of the status result, with the peak of the execution its status comes from. */
const task = (name: string, status: unknown, dependsOn: string[], inputs: string[], peak: number | null = null) =>
    ({ name, hash: `hash-${name}`, status, inputs, output: `.tasks.${name}.output`, dependsOn, peakBytes: peak !== null ? some(BigInt(Math.round(peak))) : none, stopped: none });

/** A dataset of the status result. */
const dataset = (path: string, status: string, hash: string | null, producedBy: string | null) =>
    ({ path, status: variant(status, null), hash: hash !== null ? some(hash) : none, isTaskOutput: producedBy !== null, producedBy: producedBy !== null ? some(producedBy) : none });

/** A dataset list entry (type / size / hash). */
const entry = (path: string, type: unknown, size: number | null, hash: string | null) =>
    variant('dataset', { path, type, hash: hash !== null ? some(hash) : none, size: size !== null ? some(BigInt(size)) : none });

const rowsType = toEastTypeValue(ArrayType(StructType({ sku: StringType, units: FloatType })));
const paramsType = toEastTypeValue(StructType({ horizon: FloatType }));
const forecastType = toEastTypeValue(DictType(StringType, StructType({ units: FloatType })));

/** How {@link rackRun} plays out. */
export interface RackRunOptions {
    /** Whether the run is live; else it has ended, `train` failed */
    readonly live: boolean;
    /** While live, whether the run has been asked to stop and has not yet */
    readonly stopping?: boolean;
    /** While live, whether `optimise` has run and completed, a second ago, though the record still says it waits */
    readonly optimiseDone?: boolean;
    /** What `rack-a` has free as the record's last write found it; 3 cores and 6 GB unless given */
    readonly free?: { readonly cores: bigint; readonly memoryBytes: bigint };
}

/**
 * The issue's scenario: `e3 dataflow run . main --rack` runs in another
 * terminal on a rack of 16 cores, `rack-a`. `ingest` is served from the
 * cache; `features` ran here (the policy does not select it); `train` is on
 * the rack; `forecast` is split, five of its units claimed by the rack and one
 * queued; `optimise` is queued with no rack having room; `score`'s input
 * transfer failed, so it runs here; `report` waits on its upstream tasks.
 * After the run, `train` has failed.
 *
 * @param options - Whether the run is live, and how
 * @returns The store actions that draw it, and its placement record
 */
export function rackRun(options: RackRunOptions): { actions: Action[]; record: RackPlacementRecord } {
    const live = options.live;
    const optimiseDone = live && options.optimiseDone === true;
    const inProgress = (msAgo: number) => variant('in-progress', { pid: some(4242n), startedAt: some(iso(msAgo)) });
    const done = variant('up-to-date', { cached: false });
    const tasks = [
        task('ingest', variant('up-to-date', { cached: true }), [], ['.inputs.sales'], 310 * MB),
        task('features', done, ['ingest'], ['.inputs.params', '.tasks.ingest.output'], 1.8 * GB),
        task('train', live ? inProgress(30_000) : variant('failed', { exitCode: 1n, completedAt: none }), ['features'], ['.tasks.features.output']),
        task('forecast', live ? inProgress(30_000) : done, ['features'], ['.tasks.features.output']),
        task('optimise', live && !optimiseDone ? variant('ready', null) : done, ['features'], ['.inputs.overrides', '.tasks.features.output']),
        task('score', live ? inProgress(12_000) : done, ['features'], ['.tasks.features.output']),
        task('report', variant('waiting', { reason: 'Waiting for task \'forecast\'' }), ['forecast', 'score'], []),
    ];
    const datasets = [
        dataset('.inputs.sales', 'up-to-date', '9f3c1a7e2b41cafe', null),
        dataset('.inputs.params', 'up-to-date', '0a44e1b7c9d2f00d', null),
        dataset('.inputs.overrides', 'up-to-date', '5b0e88a1c3d7beef', null),
        ...tasks.map(t => dataset(t.output, 'up-to-date', `out-${t.name}`, t.name)),
    ];
    const count = (type: string) => BigInt(tasks.filter(t => (t.status as { type: string }).type === type).length);
    const status = {
        workspace: 'main', lock: none, datasets, tasks,
        summary: {
            datasets: { total: 10n, unset: 0n, stale: 0n, upToDate: 10n },
            tasks: { total: 7n, upToDate: count('up-to-date'), ready: count('ready'), waiting: count('waiting'), inProgress: count('in-progress'), failed: count('failed'), error: 0n, staleRunning: 0n },
        },
    };
    const entries = [
        entry('inputs.sales', rowsType, 10_276_044, '9f3c1a7e2b41cafe'),
        entry('inputs.params', paramsType, 1_229, '0a44e1b7c9d2f00d'),
        entry('inputs.overrides', rowsType, 2_150, '5b0e88a1c3d7beef'),
        entry('tasks.ingest', rowsType, 12_687_000, 'out-ingest'),
        entry('tasks.features', paramsType, 432_600_000, 'out-features'),
        entry('tasks.train', paramsType, null, null),
        entry('tasks.forecast', forecastType, null, null),
        entry('tasks.optimise', rowsType, null, null),
        entry('tasks.score', paramsType, null, null),
        entry('tasks.report', toEastTypeValue(StringType), null, null),
    ];
    const budget = some({ cores: 8n, memory: BigInt(14 * GB), coresInUse: 0n, memoryInUse: 0n });
    const execution = live
        ? {
            state: { runId: 'run-7', status: variant(options.stopping === true ? 'stopping' : 'running', null), startedAt: iso(40_000), completedAt: none, summary: none,
                events: [], nextSeq: 7n, lastSeq: 7n, budget, waiting: [], splits: [] },
            events: [
                variant('cached', { task: 'ingest', timestamp: iso(40_000) }),
                variant('start', { task: 'features', timestamp: iso(40_000) }),
                variant('complete', { task: 'features', timestamp: iso(31_000), duration: 9_100, peakBytes: some(BigInt(Math.round(1.8 * GB))) }),
                variant('start', { task: 'train', timestamp: iso(30_000) }),
                variant('start', { task: 'forecast', timestamp: iso(30_000) }),
                variant('start', { task: 'score', timestamp: iso(12_000) }),
                variant('start', { task: 'optimise', timestamp: iso(4_000) }),
                ...(optimiseDone ? [variant('complete', { task: 'optimise', timestamp: iso(1_000), duration: 3_000, peakBytes: none })] : []),
            ],
            startedAt: iso(40_000),
        }
        : {
            state: {
                runId: 'run-7', status: variant('failed', null), startedAt: iso(180_000), completedAt: some(iso(46_000)),
                summary: some({ executed: 5n, cached: 1n, failed: 1n, skipped: 1n, waiting: 0n, duration: 134_000 }), events: [], nextSeq: 12n, lastSeq: 12n, budget, waiting: [], splits: [],
            },
            events: [
                variant('cached', { task: 'ingest', timestamp: iso(180_000) }),
                variant('start', { task: 'features', timestamp: iso(180_000) }),
                variant('complete', { task: 'features', timestamp: iso(171_000), duration: 9_100, peakBytes: some(BigInt(Math.round(1.8 * GB))) }),
                variant('start', { task: 'train', timestamp: iso(170_000) }),
                variant('start', { task: 'forecast', timestamp: iso(170_000) }),
                variant('complete', { task: 'forecast', timestamp: iso(120_000), duration: 50_000, peakBytes: none }),
                variant('start', { task: 'score', timestamp: iso(152_000) }),
                variant('complete', { task: 'score', timestamp: iso(110_000), duration: 42_000, peakBytes: none }),
                variant('start', { task: 'optimise', timestamp: iso(144_000) }),
                variant('complete', { task: 'optimise', timestamp: iso(100_000), duration: 44_000, peakBytes: none }),
                variant('failed', { task: 'train', timestamp: iso(60_000), duration: 41_900, exitCode: 1n }),
                variant('input_unavailable', { task: 'report', timestamp: iso(60_000), reason: 'waiting on train' }),
            ],
            startedAt: iso(180_000),
        };
    const free = options.free ?? { cores: 3n, memoryBytes: BigInt(6 * GB) };
    const record: RackPlacementRecord = {
        runId: 'run-7', workspace: 'main', owner: { pid: 4242n, pidStartTime: 1n, bootId: 'boot' }, final: !live, at: iso(500),
        racks: [{ label: 'rack-a', resources: some({ total: { cores: 16n, memoryBytes: BigInt(64 * GB), gpus: 0n }, free: { ...free, gpus: 0n } }), slots: { total: 16n, busy: 13n } }],
        claimed: live ? 6n : 0n,
        tasks: [
            { task: 'train', where: variant('rack', { rack: 'rack-a', since: iso(30_000) }), units: none },
            { task: 'forecast', where: variant('rack', { rack: 'rack-a', since: iso(29_000) }), units: some(live ? { rack: 5n, queued: 1n, fellBack: 0n } : { rack: 8n, queued: 0n, fellBack: 0n }) },
            live
                // Queued as the wait began: rack-a then had 3 cores and 6 GB free
                ? { task: 'optimise', units: none, where: variant('queued', { rack: 'rack-a', cores: 4n, memory: BigInt(8 * GB), gpu: false,
                    free: some({ cores: 3n, memoryBytes: BigInt(6 * GB), gpus: 0n }), since: iso(4_000) }) }
                : { task: 'optimise', where: variant('rack', { rack: 'rack-a', since: iso(140_000) }), units: none },
            { task: 'score', where: variant('fell_back', { reason: 'input-transfer-failed: connection reset' }), units: none },
        ],
        summary: {
            placed: [{ rackLabel: 'rack-a', tasks: live ? 1n : 2n, units: live ? 5n : 8n, calls: 0n }],
            waited: 2n, longestWaitMs: 38_400n, ranAgain: 0n, transfersRetried: 0n, ranLocally: 1n,
        },
    };
    return {
        record,
        actions: [
            { type: 'data/workspaces', workspaces: [{ name: 'main', deployed: true, packageName: some('demand'), packageVersion: some('1.4.2') }] as never },
            { type: 'data/workspaceState', ws: 'main', state: { packageName: 'demand', packageVersion: '1.4.2', packageHash: 'p', deployedAt: new Date(NOW - 3 * 86_400_000), currentRunId: none } as never },
            { type: 'data/status', ws: 'main', result: status as never, at: NOW - 400 },
            { type: 'data/datasets', ws: 'main', entries: entries as never },
            { type: 'data/taskList', ws: 'main', tasks: tasks.map(t => ({ name: t.name, hash: t.hash, role: variant('data', null) })) as never },
            { type: 'data/execution', ws: 'main', state: execution.state as never, events: execution.events as never, startedAt: execution.startedAt },
        ],
    };
}
