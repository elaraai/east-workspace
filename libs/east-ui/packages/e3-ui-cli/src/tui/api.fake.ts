/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * An in-memory {@link Api} for the frame specs — a builder
 * (`fakeRepo().workspace('main').task('forecast', { … })`) that serves
 * workspace status and what holds a workspace, `datasetGetPage` windows and `datasetFindKey` over
 * synthetic values — a record's rows, and its indexes' windows in index
 * order — log chunks, executions, a record's signature and commits, and a
 * scripted dataflow whose events arrive over time. Every view spec drives it.
 *
 * @packageDocumentation
 */

import {
    ApiError,
    DatasetHashMismatchError,
    type DataflowBudget,
    type DataflowEvent,
    type DataflowExecutionState,
    type DataflowGraph,
    type DataflowOptions,
    type DatasetFindQuery,
    type DatasetStatusDetail,
    type ExecutionListItem,
    type ExecutionStateOptions,
    type ListEntry,
    type LockStatus,
    type RecordCommitInfo,
    type RecordHistoryResult,
    type RecordSignature,
    type RepositoryStatus,
    type SplitProgress,
    type TaskDetails,
    type TaskListItem,
    type TaskLogChunk,
    type TaskStatus,
    type UnitWait,
    type WorkspaceInfo,
    type WorkspaceStatusResult,
} from '@elaraai/e3-api-client';
import type { DataManifest, DataflowLoad, RecordSourceSignature, RecordSummaryTotals, TreePath, WorkspaceState } from '@elaraai/e3-types';
import { DATAFLOW_POLL_EVENTS_MAX, encodeDatasetBlob, indexWindowType } from '@elaraai/e3-types';
import {
    IntegerType,
    NullType,
    SortedMap,
    StringType,
    compareFor,
    decodeBeast2For,
    encodeBeast2For,
    equalFor,
    isVariant,
    none,
    parseFor,
    printFor,
    some,
    toEastTypeValue,
    variant,
    type EastType,
    type EastTypeValue,
} from '@elaraai/east';
import { findKeyInline, variantStringCases } from '@elaraai/east-ui/internal';
import { createHash } from 'node:crypto';
import type { RackPlacementRecord } from '@elaraai/e3-cli/internal';
import type { Api } from './api.js';
import { dottedPath } from './api.js';

/** A poll's cursor, as the call log prints it. */
const printSeq = printFor(IntegerType);
const sameString = equalFor(StringType);
const compareString = compareFor(StringType);

/** Whether a Variant key is `Option<String>`. */
function isOptionStringType(keyType: EastTypeValue): boolean {
    if (keyType.type !== 'Variant') return false;
    const cases = keyType.value as { name: string; type: EastTypeValue }[];
    return cases.length === 2
        && cases.some(c => sameString(c.name, 'none') && c.type.type === 'Null')
        && cases.some(c => sameString(c.name, 'some') && c.type.type === 'String');
}

/** A task's fixture. */
export interface FakeTask {
    name: string;
    status: TaskStatus;
    inputs: string[];
    dependsOn: string[];
    /** The output's East type + value; `undefined` = no output yet. */
    output?: { type: EastType | EastTypeValue; value: unknown } | undefined;
    /** The output path (default `.tasks.<name>.output`, or `.records.<record>` for a fed load). */
    outputPath?: string | undefined;
    /** Composite record source fed by this load node (`undefined` for regular tasks). */
    load?: DataflowLoad | undefined;
    /** A `ui` task's data manifest; absent for a data task. */
    manifest?: DataManifest | undefined;
    logs?: { stdout?: string; stderr?: string; executionId?: string; inputsHash?: string; ended?: boolean } | undefined;
    executions?: ExecutionListItem[] | undefined;
    /** Marks the output as a legacy, un-pageable blob (`dataset_not_indexed`). */
    notIndexed?: boolean | undefined;
    /** Marks the output as too large to page (`dataset_too_large`). */
    tooLarge?: boolean | undefined;
    /** The peak memory, in bytes, of the execution the task's status comes from. */
    peakBytes?: number | undefined;
}

/** An input's fixture. */
export interface FakeInput {
    name: string;
    type: EastType | EastTypeValue;
    /** `undefined` = unset. */
    value?: unknown;
    status?: 'unset' | 'stale' | 'up-to-date' | undefined;
}

/** An index of a record's fixture: its key and projection, and the entries a row makes. */
export interface FakeIndex {
    name: string;
    keyType: EastType;
    /** The projection's type; `Null` for an index whose reads join the rows;
     *  a summary's totals. */
    valueType: EastType;
    multi?: boolean | undefined;
    /** A summary (#1039): each index key's entries summed into one, standing
     *  for every row of its key — a row's `value` is what it adds to the
     *  totals, `{ count, ms }` — its windows' `key` Null, and a joined read
     *  refused, as the server's. */
    summary?: boolean | undefined;
    /** A row's entries: each index key it sorts under, with what the index projects. */
    entries: (key: unknown, row: unknown) => { ik: unknown; value: unknown }[];
}

/** A record's fixture. */
export interface FakeRecord {
    name: string;
    /** The record's type (a Dict for a record with indexes). */
    type: EastType;
    /** `undefined` = no state. */
    value?: unknown;
    mutations?: { name: string; form: 'reduce' | 'edit' | 'patch' }[] | undefined;
    indexes?: FakeIndex[] | undefined;
    /** Composite record sources (empty for a single-source record). */
    sources?: RecordSourceSignature[] | undefined;
    /** Optional per-source executions & logs for manual (non-fed) external loads. */
    manualLoads?: Record<string, { executions?: ExecutionListItem[] | undefined; logs?: FakeTask['logs'] | undefined }> | undefined;
    /** Its commits, newest first. */
    commits?: RecordCommitInfo[] | undefined;
}

/** The fake's own (mutable) record of a dataflow execution. */
export interface FakeExecution {
    /** The run's id: a launched run's own; for a fixture that names none, one
     *  made of when it started. */
    id?: string | undefined;
    /** The sequence number the poll names as the run's last event: its last
     *  event's place, unless a spec has it run ahead of the events, as a
     *  store's summary might. */
    lastSeq?: number | undefined;
    status: 'running' | 'completed' | 'failed' | 'aborted';
    startedAt: Date;
    completedAt: Date | null;
    events: DataflowEvent[];
    /** The tasks and units waiting for room, which the poll serves while the run runs. */
    waiting?: UnitWait[] | undefined;
    /** Each split task's progress, which the poll serves while the run runs. */
    splits?: SplitProgress[] | undefined;
}

/** A workspace's fixture. */
export interface FakeWorkspace {
    name: string;
    packageName?: string | undefined;
    packageVersion?: string | undefined;
    deployedAt?: Date | undefined;
    tasks: FakeTask[];
    inputs: FakeInput[];
    records?: FakeRecord[] | undefined;
    lock?: { pid: number; acquiredAt: Date; command: string } | undefined;
    /** What holds the workspace exclusively, as the lock route serves it: a deploy, and how far it has got. */
    lockStatus?: LockStatus | undefined;
    /** The latest execution, or null for never run. */
    execution?: FakeExecution | null | undefined;
}

/** A repository fixture. */
export interface FakeRepository {
    path: string;
    objectCount: bigint;
    packageCount: bigint;
    workspaces: FakeWorkspace[];
}

/** A stored dataset. */
interface Stored {
    type: EastTypeValue;
    value: unknown;
    bytes: Uint8Array;
    hash: string;
}

function sha256(bytes: Uint8Array): string {
    return createHash('sha256').update(bytes).digest('hex');
}

function typeValueOf(type: EastType | EastTypeValue): EastTypeValue {
    return isVariant(type) ? (type as EastTypeValue) : toEastTypeValue(type as EastType);
}

/** The root rows of a stored collection, or null for any other root. */
function countOf(stored: Stored): number | null {
    if (stored.type.type === 'Array') return (stored.value as unknown[]).length;
    if (stored.type.type === 'Dict') return (stored.value as Map<unknown, unknown>).size;
    if (stored.type.type === 'Set') return (stored.value as Set<unknown>).size;
    return null;
}

/** Options for {@link FakeApi.run}: how the scripted dataflow plays out. */
export interface FakeRunScript {
    /** Events emitted in order, each after `stepMs` (default 0 — all at once). */
    events: DataflowEvent[];
    /** The final status. */
    final: 'completed' | 'failed' | 'aborted';
    stepMs?: number | undefined;
}

/**
 * The fake API: a builder plus the {@link Api} it serves. Mutate the
 * fixtures between polls to simulate server-side change.
 */
export class FakeApi implements Api {
    /** Repositories on the origin (the bound repository is `default`). */
    repos: Record<string, FakeRepository> = {};
    /** Every call, for assertions. */
    calls: string[] = [];
    /** Latency added to every call, in milliseconds. */
    latencyMs = 0;
    /** When set, a call whose name begins with `prefix` waits for `until`
     *  before it answers: a response a spec holds back until it has seen what
     *  the view shows without it. */
    hold: { prefix: string; until: Promise<void> } | null = null;
    /** When set, every call rejects with it (simulates an unreachable server). */
    failWith: Error | null = null;
    /** What the server's byte budget does to wide rows: no page window carries more than this many rows (null = as asked). */
    pageRowCap: number | null = null;
    /** Whether the status reports the stored geometry (`rows` / `segments`), as the real server does for an indexed collection. */
    geometry = false;
    /** The bound repository. */
    repo = 'default';
    /** The identity `whoami` would print. */
    identity: string | null = null;
    /** The server's budget, which the poll and `dataflowBudget` serve; null for a server whose runners hold none. */
    budget: DataflowBudget | null = null;
    /** Per workspace: the placement record a local repository's rack run keeps, which `rackPlacement` serves once {@link local} says the fake is a local repository's. */
    placements: Record<string, RackPlacementRecord | null> = {};
    /** Reads a workspace's placement record: present only on a local repository's fake ({@link local}), as on a local session. */
    rackPlacement?: (ws: string) => Promise<RackPlacementRecord | null>;
    private readonly stores = new Map<string, Stored>();
    private readonly runTimers: ReturnType<typeof setTimeout>[] = [];
    /** The runs launched, which number each one's id. */
    private launches = 0;

    constructor() {
        this.repos['default'] = { path: '/fake/default', objectCount: 0n, packageCount: 0n, workspaces: [] };
    }

    /** Adds (or returns) a workspace of the bound repository. */
    workspace(name: string, init: Partial<Omit<FakeWorkspace, 'name'>> = {}): FakeWorkspace {
        const repo = this.repos[this.repo]!;
        let ws = repo.workspaces.find(w => sameString(w.name, name));
        if (ws === undefined) {
            ws = { name, tasks: [], inputs: [], packageName: 'demand', packageVersion: '1.4.2', deployedAt: new Date(Date.now() - 3 * 86_400_000), execution: null, ...init };
            repo.workspaces.push(ws);
        }
        return ws;
    }

    /** Adds a task to a workspace. */
    task(ws: string, task: FakeTask): this {
        const w = this.workspace(ws);
        w.tasks = [...w.tasks.filter(t => !sameString(t.name, task.name)), task];
        if (task.output !== undefined) this.store(ws, this.outputPathOf(task), task.output.type, task.output.value);
        return this;
    }

    /** Adds an input to a workspace. */
    input(ws: string, input: FakeInput): this {
        const w = this.workspace(ws);
        w.inputs = [...w.inputs.filter(i => !sameString(i.name, input.name)), input];
        if (input.value !== undefined) this.store(ws, `.inputs.${input.name}`, input.type, input.value);
        return this;
    }

    /** Adds a record to a workspace. */
    record(ws: string, record: FakeRecord): this {
        const w = this.workspace(ws);
        w.records = [...(w.records ?? []).filter(r => !sameString(r.name, record.name)), record];
        if (record.value !== undefined) this.store(ws, `.records.${record.name}`, record.type, record.value);
        return this;
    }

    /** Stores a dataset value (as the server would, segmented for collections). */
    store(ws: string, path: string, type: EastType | EastTypeValue, value: unknown): Stored {
        const tv = typeValueOf(type);
        const bytes = encodeDatasetBlob(tv, value);
        const stored: Stored = { type: tv, value, bytes, hash: sha256(bytes) };
        this.stores.set(`${ws}${path}`, stored);
        return stored;
    }

    /** The stored dataset at a path, if any. */
    stored(ws: string, path: string): Stored | undefined {
        return this.stores.get(`${ws}${path}`);
    }

    /** Scripts a dataflow run: the next `dataflowExecuteLaunch` plays `script`. */
    private script: FakeRunScript | null = null;
    run(script: FakeRunScript): this {
        this.script = script;
        return this;
    }

    /** Stops every scripted timer (call from `afterEach`). */
    dispose(): void {
        for (const t of this.runTimers) clearTimeout(t);
        this.runTimers.length = 0;
    }

    private async call<T>(name: string, fn: () => T): Promise<T> {
        this.calls.push(name);
        if (this.latencyMs > 0) await new Promise(resolve => setTimeout(resolve, this.latencyMs));
        if (this.hold !== null && name.startsWith(this.hold.prefix)) await this.hold.until;
        if (this.failWith !== null) throw this.failWith;
        return fn();
    }

    private ws(name: string): FakeWorkspace {
        const w = this.repos[this.repo]?.workspaces.find(x => sameString(x.name, name));
        if (w === undefined) throw new ApiError('workspace_not_found', { workspace: name });
        return w;
    }

    /** A workspace with a package deployed: one with none has no status, tasks or datasets, as on the server. */
    private deployed(name: string): FakeWorkspace {
        const w = this.ws(name);
        if (w.packageName === undefined) throw new ApiError('workspace_not_deployed', { workspace: name });
        return w;
    }

    private findTask(ws: FakeWorkspace, name: string): FakeTask {
        const t = ws.tasks.find(x => sameString(x.name, name));
        if (t !== undefined) return t;
        // Manual external load sources `<record>.<source>` also serve taskGet / executions / logs.
        const dot = name.lastIndexOf('.');
        if (dot > 0 && dot < name.length - 1) {
            const recName = name.slice(0, dot);
            const srcName = name.slice(dot + 1);
            const rec = ws.records?.find(r => sameString(r.name, recName));
            const src = rec?.sources?.find(s => s.external && sameString(s.name, srcName));
            if (rec !== undefined && src !== undefined) {
                const manual = rec.manualLoads?.[srcName];
                return {
                    name,
                    status: variant('ready', null),
                    inputs: src.feed.type === 'some' ? [dottedPath(src.feed.value)] : [],
                    dependsOn: [],
                    load: { record: recName, source: srcName },
                    executions: manual?.executions ?? [],
                    logs: manual?.logs,
                };
            }
        }
        throw new ApiError('task_not_found', { task: name });
    }

    private findRecord(ws: FakeWorkspace, name: string): FakeRecord {
        const r = ws.records?.find(x => sameString(x.name, name));
        if (r === undefined) throw new ApiError('dataset_not_found', { workspace: ws.name, path: name });
        return r;
    }

    /** The record at a dataset path, if any. */
    private recordAt(ws: FakeWorkspace, path: string): FakeRecord | undefined {
        return ws.records?.find(r => sameString(`.records.${r.name}`, path));
    }

    /** A record's index entries in index order: by index key, then by the row's
     *  key — a summary's, one an index key, its totals the sum of its rows'. */
    private indexEntries(record: FakeRecord, index: FakeIndex, value: Map<unknown, unknown>): { ik: unknown; key: unknown; value: unknown; row: unknown }[] {
        const byIk = compareFor(toEastTypeValue(index.keyType));
        if (index.summary === true) {
            const totals = new SortedMap<unknown, RecordSummaryTotals>(undefined, byIk);
            for (const [key, row] of value) {
                for (const entry of index.entries(key, row)) {
                    const add = entry.value as RecordSummaryTotals;
                    const held = totals.get(entry.ik) ?? { count: 0n, ms: 0n };
                    totals.set(entry.ik, { count: held.count + add.count, ms: held.ms + add.ms });
                }
            }
            return [...totals].map(([ik, sum]) => ({ ik, key: null, value: sum, row: null }));
        }
        const byKey = compareFor(toEastTypeValue((record.type as unknown as { key: EastType }).key));
        const out: { ik: unknown; key: unknown; value: unknown; row: unknown }[] = [];
        for (const [key, row] of value) {
            for (const entry of index.entries(key, row)) out.push({ ik: entry.ik, key, value: entry.value, row });
        }
        return out.sort((a, b) => byIk(a.ik, b.ik) || byKey(a.key, b.key));
    }

    /** A record's index named by a page window or a key search. */
    private indexOf(w: FakeWorkspace, path: string, name: string): { record: FakeRecord; index: FakeIndex } {
        const record = this.recordAt(w, path);
        const index = record?.indexes?.find(i => sameString(i.name, name));
        if (record === undefined || index === undefined) throw new ApiError('index_not_found', `${path} has no index ${name}`);
        return { record, index };
    }

    private outputPathOf(t: FakeTask): string {
        if (t.outputPath !== undefined) return t.outputPath;
        return t.load !== undefined ? `.records.${t.load.record}` : `.tasks.${t.name}.output`;
    }

    private datasetPathStatus(w: FakeWorkspace, path: string): { status: 'unset' | 'stale' | 'up-to-date'; hash: string | null; isTaskOutput: boolean; producedBy: string | null } {
        const task = w.tasks.find(t => t.load === undefined && sameString(this.outputPathOf(t), path));
        const stored = this.stored(w.name, path);
        if (task !== undefined) {
            return { status: stored === undefined ? 'unset' : task.status.type === 'up-to-date' ? 'up-to-date' : 'stale', hash: stored?.hash ?? null, isTaskOutput: true, producedBy: task.name };
        }
        const input = w.inputs.find(i => sameString(`.inputs.${i.name}`, path));
        if (input !== undefined) {
            return { status: input.status ?? (stored === undefined ? 'unset' : 'up-to-date'), hash: stored?.hash ?? null, isTaskOutput: false, producedBy: null };
        }
        // Mirror e3-core workspaceStatus: a composite record is marked stale if any fed load targeting it is not up-to-date.
        const staleFedLoad = w.tasks.some(t => t.load !== undefined && sameString(this.outputPathOf(t), path) && t.status.type !== 'up-to-date');
        return {
            status: stored === undefined ? 'unset' : staleFedLoad ? 'stale' : 'up-to-date',
            hash: stored?.hash ?? null,
            isTaskOutput: false,
            producedBy: null,
        };
    }

    private allPaths(w: FakeWorkspace): string[] {
        return [
            ...w.inputs.map(i => `.inputs.${i.name}`),
            ...w.tasks.filter(t => t.load === undefined).map(t => this.outputPathOf(t)),
            ...(w.records ?? []).map(r => `.records.${r.name}`),
        ];
    }

    /**
     * Makes the fake a local repository's: it reads each workspace's placement
     * record ({@link placements}), recording `rackPlacement <ws>` as a call.
     * A fake left without it is a remote session's, which reads none.
     */
    local(): this {
        this.rackPlacement = (ws) => this.call(`rackPlacement ${ws}`, () => this.placements[ws] ?? null);
        return this;
    }

    /** A view of this fake bound to another repository. */
    withRepo(repo: string): Api {
        const bound = Object.create(this) as FakeApi;
        bound.repo = repo;
        return bound;
    }

    async repoList(): Promise<string[]> {
        return this.call('repoList', () => Object.keys(this.repos));
    }

    async repoStatus(repo: string): Promise<RepositoryStatus> {
        return this.call(`repoStatus ${repo}`, () => {
            const r = this.repos[repo];
            if (r === undefined) throw new ApiError('repository_not_found', { repo });
            return { path: r.path, objectCount: r.objectCount, packageCount: r.packageCount, workspaceCount: BigInt(r.workspaces.length) };
        });
    }

    async workspaceList(): Promise<WorkspaceInfo[]> {
        return this.call('workspaceList', () => (this.repos[this.repo]?.workspaces ?? []).map(w => ({
            name: w.name,
            deployed: w.packageName !== undefined,
            packageName: w.packageName !== undefined ? some(w.packageName) : none,
            packageVersion: w.packageVersion !== undefined ? some(w.packageVersion) : none,
        })));
    }

    async workspaceGet(ws: string): Promise<WorkspaceState | null> {
        return this.call(`workspaceGet ${ws}`, () => {
            const w = this.ws(ws);
            if (w.packageName === undefined) return null;
            return {
                packageName: w.packageName,
                packageVersion: w.packageVersion ?? '0.0.0',
                packageHash: sha256(new TextEncoder().encode(`${w.packageName}@${w.packageVersion}`)),
                deployedAt: w.deployedAt ?? new Date(0),
                currentRunId: none,
            };
        });
    }

    async workspaceStatus(ws: string): Promise<WorkspaceStatusResult> {
        return this.call(`workspaceStatus ${ws}`, () => {
            const w = this.deployed(ws);
            const datasets = this.allPaths(w).map(path => {
                const s = this.datasetPathStatus(w, path);
                return { path, status: variant(s.status, null), hash: s.hash !== null ? some(s.hash) : none, isTaskOutput: s.isTaskOutput, producedBy: s.producedBy !== null ? some(s.producedBy) : none };
            });
            const tasks = w.tasks.map(t => ({
                name: t.name,
                hash: sha256(new TextEncoder().encode(t.name)),
                status: t.status,
                inputs: t.inputs,
                output: this.outputPathOf(t),
                dependsOn: t.dependsOn,
                peakBytes: t.peakBytes !== undefined ? some(BigInt(t.peakBytes)) : none,
                stopped: none,
            }));
            const count = (pred: (t: FakeTask) => boolean) => BigInt(w.tasks.filter(pred).length);
            const dcount = (status: string) => BigInt(datasets.filter(d => d.status.type === status).length);
            return {
                workspace: w.name,
                lock: w.lock !== undefined ? some({ pid: BigInt(w.lock.pid), acquiredAt: w.lock.acquiredAt, bootId: none, command: some(w.lock.command) }) : none,
                datasets,
                tasks,
                summary: {
                    datasets: { total: BigInt(datasets.length), unset: dcount('unset'), stale: dcount('stale'), upToDate: dcount('up-to-date') },
                    tasks: {
                        total: BigInt(w.tasks.length),
                        upToDate: count(t => t.status.type === 'up-to-date'),
                        ready: count(t => t.status.type === 'ready'),
                        waiting: count(t => t.status.type === 'waiting'),
                        inProgress: count(t => t.status.type === 'in-progress'),
                        failed: count(t => t.status.type === 'failed'),
                        error: count(t => t.status.type === 'error'),
                        staleRunning: count(t => t.status.type === 'stale-running'),
                    },
                },
            } as WorkspaceStatusResult;
        });
    }

    async workspaceLock(ws: string): Promise<LockStatus | null> {
        // The route answers for any name: nothing holds a workspace that does not exist.
        return this.call(`workspaceLock ${ws}`, () => this.repos[this.repo]?.workspaces.find(w => sameString(w.name, ws))?.lockStatus ?? null);
    }

    async taskList(ws: string): Promise<TaskListItem[]> {
        return this.call(`taskList ${ws}`, () => this.deployed(ws).tasks
            .filter(t => t.load === undefined)
            .map(t => ({
                name: t.name,
                hash: sha256(new TextEncoder().encode(t.name)),
                role: t.manifest !== undefined ? variant('ui', t.manifest) : variant('data', null),
            })));
    }

    async dataflowGraph(ws: string): Promise<DataflowGraph> {
        return this.call(`dataflowGraph ${ws}`, () => ({
            tasks: this.deployed(ws).tasks.map(t => ({
                name: t.name,
                hash: sha256(new TextEncoder().encode(t.name)),
                inputs: t.inputs,
                output: this.outputPathOf(t),
                dependsOn: t.dependsOn,
                load: t.load !== undefined ? some(t.load) : none,
            })),
        }));
    }

    async taskGet(ws: string, task: string): Promise<TaskDetails> {
        return this.call(`taskGet ${ws}.${task}`, () => {
            const w = this.deployed(ws);
            const t = this.findTask(w, task);
            const toPath = (p: string): TreePath => p.split('.').filter(Boolean).map(s => variant('field', s));
            // Mirror e3-core buildLoadStage1TaskObject: composite load tasks expose empty input/output TreePaths.
            const inputs = t.load !== undefined
                ? [
                    { path: [] as TreePath, index: none, source: none, partition: none },
                    { path: [] as TreePath, index: none, source: none, partition: none },
                ]
                : t.inputs.map(p => ({ path: toPath(p), index: none, source: none, partition: none }));
            const output = t.load !== undefined
                ? { path: [] as TreePath, kind: variant('dict' as const, { merge: none }) }
                : { path: toPath(this.outputPathOf(t)), kind: variant('value' as const, null) };
            return {
                name: t.name,
                hash: sha256(new TextEncoder().encode(t.name)),
                body: variant('east', { program: '', before: [] }),
                runner: variant('east_node', { platforms: [], decode: variant('lazy', null) }),
                inputs,
                output,
                role: t.manifest !== undefined ? variant('ui', t.manifest) : variant('data', null),
            };
        });
    }

    async taskExecutionList(ws: string, task: string): Promise<ExecutionListItem[]> {
        return this.call(`taskExecutionList ${ws}.${task}`, () => this.findTask(this.deployed(ws), task).executions ?? []);
    }

    async datasetList(ws: string): Promise<ListEntry[]> {
        return this.call(`datasetList ${ws}`, () => {
            const w = this.deployed(ws);
            const entries: ListEntry[] = [];
            for (const path of this.allPaths(w)) {
                const stored = this.stored(w.name, path);
                const task = w.tasks.find(t => t.load === undefined && sameString(this.outputPathOf(t), path));
                const declared = w.inputs.find(i => sameString(`.inputs.${i.name}`, path))?.type ?? task?.output?.type ?? this.recordAt(w, path)?.type;
                const type = stored?.type ?? (declared !== undefined ? typeValueOf(declared) : toEastTypeValue({ type: 'Null' } as EastType));
                // The real listing shows a task's subtree as one leaf at `.tasks.<name>` (the output's type / hash / size).
                const listed = task !== undefined && sameString(path, `.tasks.${task.name}.output`) ? `tasks.${task.name}` : path.replace(/^\./, '');
                entries.push(variant('dataset', {
                    path: listed,
                    type,
                    hash: stored !== undefined ? some(stored.hash) : none,
                    size: stored !== undefined ? some(BigInt(stored.bytes.length)) : none,
                }));
            }
            return entries;
        });
    }

    async datasetGetStatus(ws: string, path: TreePath): Promise<DatasetStatusDetail> {
        return this.call(`datasetGetStatus ${ws}${dottedPath(path)}`, () => {
            const w = this.ws(ws);
            const dotted = dottedPath(path);
            const stored = this.stored(w.name, dotted);
            const input = w.inputs.find(i => sameString(`.inputs.${i.name}`, dotted));
            const task = w.tasks.find(t => t.load === undefined && sameString(this.outputPathOf(t), dotted));
            const record = this.recordAt(w, dotted);
            if (input === undefined && task === undefined && record === undefined) throw new ApiError('dataset_not_found', { workspace: ws, path: dotted });
            const declared = input?.type ?? task?.output?.type ?? record?.type;
            const type = stored?.type ?? (declared !== undefined ? typeValueOf(declared) : toEastTypeValue({ type: 'Null' } as EastType));
            const rows = this.geometry && stored !== undefined ? countOf(stored) : null;
            return {
                path: dotted,
                type,
                refType: stored === undefined ? 'unassigned' : 'value',
                hash: stored !== undefined ? some(stored.hash) : none,
                size: stored !== undefined ? some(BigInt(stored.bytes.length)) : none,
                // One segment stands in for the stored geometry when it is modelled at all.
                segments: rows !== null ? some(1n) : none,
                rows: rows !== null ? some(BigInt(rows)) : none,
            };
        });
    }

    async datasetGet(ws: string, path: TreePath): Promise<{ data: Uint8Array; hash: string; size: number }> {
        return this.call(`datasetGet ${ws}${dottedPath(path)}`, () => {
            const stored = this.stored(ws, dottedPath(path));
            if (stored === undefined) throw new ApiError('dataset_not_found', { workspace: ws, path: dottedPath(path) });
            return { data: stored.bytes, hash: stored.hash, size: stored.bytes.length };
        });
    }

    /** The stored bytes in chunks of this many, as a stream arrives in several. */
    streamChunkBytes = 64 * 1024;

    async datasetGetStream(ws: string, path: TreePath): Promise<{ hash: string; chunks: AsyncIterable<Uint8Array> }> {
        return this.call(`datasetGetStream ${ws}${dottedPath(path)}`, () => {
            const stored = this.stored(ws, dottedPath(path));
            if (stored === undefined) throw new ApiError('dataset_not_found', { workspace: ws, path: dottedPath(path) });
            const { bytes } = stored;
            const size = this.streamChunkBytes;
            return {
                hash: stored.hash,
                chunks: (async function* () {
                    for (let at = 0; at < bytes.length; at += size) yield bytes.subarray(at, at + size);
                })(),
            };
        });
    }

    async datasetGetPage(ws: string, path: TreePath, window: ({ offset: number; limit: number } | { segment: number }) & { hash?: string; index?: string; join?: boolean }) {
        const through = window.index !== undefined ? ` #${window.index}${window.join === true ? '+join' : ''}` : '';
        return this.call(`datasetGetPage ${ws}${dottedPath(path)} ${'offset' in window ? `${window.offset}+${window.limit}` : `seg${window.segment}`}${through}`, () => {
            const w = this.ws(ws);
            const dotted = dottedPath(path);
            const stored = this.stored(w.name, dotted);
            if (stored === undefined) throw new ApiError('dataset_not_found', { workspace: ws, path: dotted });
            const task = w.tasks.find(t => t.load === undefined && sameString(this.outputPathOf(t), dotted));
            if (task?.notIndexed === true) throw new ApiError('dataset_not_indexed', 'this value predates paged storage');
            if (task?.tooLarge === true) throw new ApiError('dataset_too_large', 'the page byte budget was exceeded');
            if (window.hash !== undefined && !sameString(window.hash, stored.hash)) throw new DatasetHashMismatchError('stale hash pin', stored.hash);
            if (!('offset' in window)) throw new ApiError('bad_request', 'segment windows are not served by the fake');
            if (window.index !== undefined) {
                // An index's window: its entries in index order, the row each names
                // filled in when the read joins, and the index's own totals.
                const { record, index } = this.indexOf(w, dotted, window.index);
                if (index.summary === true && window.join === true) {
                    throw new ApiError('bad_request', `index '${index.name}' of '${dotted}' is a summary: each entry stands for every row of its key and names none to join — read it without join`);
                }
                const dict = record.type as unknown as { key: EastType; value: EastType };
                const encode = encodeBeast2For(indexWindowType(index.summary === true ? NullType : dict.key, index.keyType, index.valueType, dict.value));
                const entries = this.indexEntries(record, index, stored.value as Map<unknown, unknown>)
                    .map(e => ({ ik: e.ik, key: e.key, value: e.value, row: window.join === true ? some(e.row) : none }));
                const offset = Math.max(0, Math.min(window.offset, entries.length));
                const limit = this.pageRowCap === null ? window.limit : Math.min(window.limit, Math.max(1, this.pageRowCap));
                const slice = entries.slice(offset, offset + limit);
                return {
                    data: encode(slice as never),
                    totalElements: entries.length,
                    totalBytes: encode(entries as never).length,
                    totalExact: true,
                    segmentCount: 1,
                    offset,
                    count: slice.length,
                    hash: stored.hash,
                };
            }
            const t = stored.type;
            let elements: unknown[];
            let build: (slice: unknown[]) => unknown;
            if (t.type === 'Array') {
                elements = stored.value as unknown[];
                build = (slice) => slice;
            } else if (t.type === 'Dict') {
                elements = [...(stored.value as Map<unknown, unknown>).entries()];
                build = (slice) => new Map(slice as [unknown, unknown][]);
            } else if (t.type === 'Set') {
                elements = [...(stored.value as Set<unknown>).values()];
                build = (slice) => new Set(slice);
            } else {
                throw new ApiError('dataset_not_pageable', 'not a collection');
            }
            const offset = Math.max(0, Math.min(window.offset, elements.length));
            const limit = this.pageRowCap === null ? window.limit : Math.min(window.limit, Math.max(1, this.pageRowCap));
            const slice = elements.slice(offset, offset + limit);
            const data = encodeBeast2For(t)(build(slice) as never);
            return {
                data,
                totalElements: elements.length,
                totalBytes: stored.bytes.length,
                totalExact: true,
                segmentCount: 1,
                offset,
                count: slice.length,
                hash: stored.hash,
            };
        });
    }

    async datasetFindKey(ws: string, path: TreePath, query: DatasetFindQuery) {
        return this.call(`datasetFindKey ${ws}${dottedPath(path)} ${JSON.stringify(query)}`, () => {
            const stored = this.stored(ws, dottedPath(path));
            if (stored === undefined) throw new ApiError('dataset_not_found', { workspace: ws, path: dottedPath(path) });
            if (query.hash !== undefined && !sameString(query.hash, stored.hash)) throw new DatasetHashMismatchError('stale hash pin', stored.hash);
            const t = stored.type;
            let keyType: EastTypeValue | null;
            let keys: unknown[];
            if (query.index !== undefined) {
                // An index is searched by its own key, over its own rows.
                const { record, index } = this.indexOf(this.ws(ws), dottedPath(path), query.index);
                keyType = toEastTypeValue(index.keyType);
                keys = this.indexEntries(record, index, stored.value as Map<unknown, unknown>).map(e => e.ik);
            } else {
                keyType = t.type === 'Dict' ? (t.value as { key: EastTypeValue }).key : t.type === 'Set' ? (t.value as EastTypeValue) : null;
                if (keyType === null) throw new ApiError('dataset_not_searchable', 'not a Set or Dict');
                keys = t.type === 'Dict' ? [...(stored.value as Map<unknown, unknown>).keys()] : [...(stored.value as Set<unknown>).values()];
            }
            if ('key' in query) {
                const parsed = parseFor(keyType)(query.key);
                if (!parsed.success) throw new ApiError('key_parse_error', `unparsable key ${query.key}`);
                // Secondary index keys are non-unique: scan the full [lower, upper) run of matching entries.
                if (query.index !== undefined) {
                    const cmp = compareFor(keyType);
                    const lower = keys.findIndex(k => cmp(k, parsed.value) >= 0);
                    if (lower === -1) return { found: false, row: keys.length, count: 0, hash: stored.hash };
                    let upper = lower;
                    while (upper < keys.length && cmp(keys[upper], parsed.value) === 0) upper += 1;
                    return { found: upper > lower, row: lower, count: upper - lower, hash: stored.hash };
                }
            } else if (!('fields' in query) && 'prefix' in query && keyType.type === 'Variant' && !isOptionStringType(keyType)) {
                // Mirror the server's refusal of bare `{ prefix }` on multi-case / non-single-String Variant keys.
                if (variantStringCases(keyType).length !== 1) {
                    throw new ApiError('bad_request', 'bare prefix query is not valid on a multi-case Variant key');
                }
            }
            const found = findKeyInline(keyType, keys, query);
            return { ...found, hash: stored.hash };
        });
    }

    async datasetSet(ws: string, path: TreePath, data: Uint8Array): Promise<void> {
        return this.call(`datasetSet ${ws}${dottedPath(path)}`, () => {
            const w = this.ws(ws);
            const dotted = dottedPath(path);
            const input = w.inputs.find(i => sameString(`.inputs.${i.name}`, dotted));
            if (input === undefined) throw new ApiError('permission_denied', { path: dotted });
            const tv = typeValueOf(input.type);
            const value = decodeBeast2For(tv)(data);
            this.stores.set(`${ws}${dotted}`, { type: tv, value, bytes: data, hash: sha256(data) });
            input.value = value;
            input.status = 'up-to-date';
        });
    }

    async dataflowExecuteLaunch(ws: string, options: DataflowOptions = {}): Promise<void> {
        const force = options.force === true ? ' --force' : options.force === false || options.force === undefined ? '' : options.force.map(task => ` --force-task ${task}`).join('');
        const flags = `${force}${options.filter != null ? ` --filter ${options.filter}` : ''}`;
        return this.call(`dataflowExecuteLaunch ${ws}${flags}`, () => {
            const w = this.ws(ws);
            if (w.lock !== undefined) throw new ApiError('workspace_locked', { workspace: ws, holder: variant('known', { pid: BigInt(w.lock.pid), acquiredAt: w.lock.acquiredAt, bootId: none, command: some(w.lock.command) }) });
            if (w.execution?.status === 'running') throw new ApiError('workspace_locked', { workspace: ws, holder: variant('unknown', null) });
            const script = this.script ?? { events: [], final: 'completed' as const };
            this.launches += 1;
            const state: FakeExecution = { id: `run-${this.launches}`, status: 'running', startedAt: new Date(), completedAt: null, events: [] };
            w.execution = state;
            const step = script.stepMs ?? 0;
            const finish = (): void => {
                state.status = script.final;
                state.completedAt = new Date();
            };
            if (step === 0) {
                state.events.push(...script.events);
                finish();
                return;
            }
            script.events.forEach((event, i) => {
                this.runTimers.push(setTimeout(() => {
                    if (w.execution !== state) return;
                    state.events.push(event);
                    if (i === script.events.length - 1) finish();
                }, step * (i + 1)));
            });
        });
    }

    /**
     * The scripted run's state and its events past the cursor, at most `limit`
     * and never more than the server's cap: an event's place in the run, from
     * 1, is its sequence number, so the cursor past the events served is the
     * place of the last, or `since` when none is served, and the run's last
     * event is its last place, as the server answers.
     */
    async dataflowExecutePoll(ws: string, window: ExecutionStateOptions): Promise<DataflowExecutionState> {
        const since = window.since ?? 0n;
        return this.call(`dataflowExecutePoll ${ws} ${printSeq(since)}${window.limit !== undefined ? ` limit ${window.limit}` : ''}`, () => {
            const w = this.ws(ws);
            const state = w.execution;
            if (state === null || state === undefined) throw new ApiError('execution_not_found', { task: ws });
            const done = state.events;
            const from = Math.min(Number(since), done.length);
            const limit = Math.min(window.limit ?? DATAFLOW_POLL_EVENTS_MAX, DATAFLOW_POLL_EVENTS_MAX);
            const served = done.slice(from, from + limit);
            return {
                runId: state.id ?? `run-at-${state.startedAt.getTime()}`,
                status: variant(state.status, null),
                startedAt: state.startedAt,
                completedAt: state.completedAt !== null ? some(state.completedAt) : none,
                summary: state.status === 'running' ? none : some({
                    executed: BigInt(done.filter(e => e.type === 'complete').length),
                    cached: BigInt(done.filter(e => e.type === 'cached').length),
                    failed: BigInt(done.filter(e => e.type === 'failed' || e.type === 'error').length),
                    skipped: BigInt(done.filter(e => e.type === 'input_unavailable').length),
                    // A task left waiting on an unassigned input has no event: the fake's runs leave none
                    waiting: 0n,
                    duration: state.completedAt !== null ? state.completedAt.getTime() - state.startedAt.getTime() : 0,
                }),
                events: served,
                nextSeq: served.length === 0 ? since : BigInt(from + served.length),
                lastSeq: BigInt(state.lastSeq ?? done.length),
                budget: this.budget !== null ? some(this.budget) : none,
                waiting: state.waiting ?? [],
                splits: state.splits ?? [],
            } as DataflowExecutionState;
        });
    }

    async dataflowBudget(ws: string): Promise<DataflowBudget | null> {
        return this.call(`dataflowBudget ${ws}`, () => {
            this.ws(ws);
            return this.budget;
        });
    }

    async dataflowCancel(ws: string): Promise<void> {
        return this.call(`dataflowCancel ${ws}`, () => {
            const w = this.ws(ws);
            const state = w.execution;
            if (state === null || state === undefined || state.status !== 'running') throw new ApiError('dataflow_error', { message: 'No active execution for this workspace' });
            this.dispose();
            state.status = 'aborted';
            state.completedAt = new Date();
        });
    }

    async taskLogs(ws: string, task: string, options: { stream?: 'stdout' | 'stderr'; offset?: number; limit?: number }): Promise<TaskLogChunk> {
        return this.call(`taskLogs ${ws}.${task} ${options.stream ?? 'stdout'} ${options.offset ?? 0}`, () => {
            const t = this.findTask(this.ws(ws), task);
            const text = t.logs?.[options.stream ?? 'stdout'] ?? '';
            if (t.executions !== undefined && t.executions.length === 0 && text === '') throw new ApiError('execution_not_found', { task });
            const bytes = new TextEncoder().encode(text);
            const offset = Math.max(0, Math.min(options.offset ?? 0, bytes.length));
            const limit = options.limit ?? 65_536;
            let end = Math.min(bytes.length, offset + limit);
            // Never split a multi-byte character (the real server's rule).
            while (end < bytes.length && end > offset && (bytes[end]! & 0xc0) === 0x80) end--;
            const slice = bytes.subarray(offset, end);
            return {
                data: new TextDecoder().decode(slice),
                offset: BigInt(offset),
                size: BigInt(slice.length),
                totalSize: BigInt(bytes.length),
                complete: end >= bytes.length,
                inputsHash: t.logs?.inputsHash ?? t.executions?.[0]?.inputsHash ?? sha256(new TextEncoder().encode(t.name)),
                executionId: t.logs?.executionId ?? t.executions?.[0]?.executionId ?? 'exec-1',
                ended: t.logs?.ended ?? (t.status.type !== 'in-progress'),
            };
        });
    }

    async recordDescribe(ws: string, record: string): Promise<RecordSignature> {
        return this.call(`recordDescribe ${ws}.${record}`, () => {
            const r = this.findRecord(this.ws(ws), record);
            return {
                name: r.name,
                mutations: (r.mutations ?? []).map(m => ({ name: m.name, argTypes: [], form: m.form })),
                // A record holding a state holds its indexes built, as a deploy leaves it
                indexes: (r.indexes ?? []).map(i => ({
                    name: i.name, keyType: toEastTypeValue(i.keyType), valueType: toEastTypeValue(i.valueType), multi: i.multi ?? false,
                    summary: i.summary ?? false,
                    built: r.value !== undefined,
                })),
                migrations: [],
                sources: [...(r.sources ?? [])].sort((a, b) => compareString(a.name, b.name)),
            };
        });
    }

    async recordHistory(ws: string, record: string, page: { limit: number; from?: string }): Promise<RecordHistoryResult> {
        return this.call(`recordHistory ${ws}.${record} ${page.from ?? 'head'}+${page.limit}`, () => {
            const commits = this.findRecord(this.ws(ws), record).commits ?? [];
            const start = page.from === undefined ? 0 : commits.findIndex(c => sameString(c.hash, page.from!));
            if (start === -1) throw new ApiError('object_not_found', { hash: page.from ?? '' });
            // The fixture's commits keep no arguments, so none is previewed
            return { commits: commits.slice(start, start + page.limit).map(c => ({ ...c, args: none })) };
        });
    }
}

/**
 * A fake repository builder.
 *
 * @returns A fresh fake API
 */
export function fakeRepo(): FakeApi {
    return new FakeApi();
}

/** A Dict<String, Struct> of `n` synthetic forecast rows (`k0000` …). */
export function dictOf(n: number): { type: EastType; value: Map<string, { store: string; day: Date; units: bigint }> } {
    const { DictType, StringType, StructType, DateTimeType, IntegerType } = eastTypes();
    const type = DictType(StringType, StructType({ store: StringType, day: DateTimeType, units: IntegerType }));
    const value = new Map<string, { store: string; day: Date; units: bigint }>();
    const stores = ['Bakery', 'Deli', 'Produce'];
    for (let i = 0; i < n; i++) {
        value.set(`k${String(i).padStart(4, '0')}`, { store: stores[i % 3]!, day: new Date(Date.UTC(2025, 8, 1 + (i % 28))), units: BigInt(1000 + (i * 37) % 400) });
    }
    return { type, value };
}

/**
 * A Dict<String, Struct> of `n` rows each carrying a `note` of `noteChars`
 * incompressible characters — the wide rows a byte-sized page shortens.
 */
export function wideDictOf(n: number, noteChars: number): { type: EastType; value: Map<string, { store: string; units: bigint; note: string }> } {
    const { DictType, StringType, StructType, IntegerType } = eastTypes();
    const type = DictType(StringType, StructType({ store: StringType, units: IntegerType, note: StringType }));
    const value = new Map<string, { store: string; units: bigint; note: string }>();
    const stores = ['Bakery', 'Deli', 'Produce'];
    const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let seed = 0x2545f491;
    const next = (): number => {
        seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
        return (seed >>> 16) % alphabet.length;
    };
    for (let i = 0; i < n; i++) {
        let note = '';
        for (let j = 0; j < noteChars; j++) note += alphabet[next()];
        value.set(`k${String(i).padStart(5, '0')}`, { store: stores[i % 3]!, units: BigInt(1000 + (i * 37) % 400), note });
    }
    return { type, value };
}

/**
 * A record's chain of `n` commits, newest first, a minute apart up to
 * `newest`: the oldest is `$init`, the rest `set_status` by two actors. A
 * commit's hash follows from its place counted from the oldest, so a chain
 * one commit longer shares every hash but the new head's.
 */
export function commitChain(n: number, newest: Date): RecordCommitInfo[] {
    const hashOf = (seq: number): string => sha256(new TextEncoder().encode(`commit ${seq}`));
    return Array.from({ length: n }, (_, i) => {
        const seq = n - 1 - i;
        return {
            hash: hashOf(seq),
            parent: seq > 0 ? some(hashOf(seq - 1)) : none,
            state: sha256(new TextEncoder().encode(`state ${seq}`)),
            mutation: seq === 0 ? '$init' : 'set_status',
            actor: seq % 2 === 0 ? 'alice' : 'bob',
            at: new Date(newest.getTime() - i * 60_000),
            delta: none,
        };
    });
}

/** The East type constructors the fixtures use (kept in one place). */
function eastTypes() {
    // Imported lazily to keep this module's static imports to values only.
    return east;
}

import * as east from '@elaraai/east';

/** Prints an East value for assertions. */
export function printValue(type: EastType | EastTypeValue, value: unknown): string {
    return printFor(typeValueOf(type))(value as never);
}
