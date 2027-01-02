/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * ReactiveDatasetCache for managing e3 dataset caching and reactivity.
 *
 * @remarks
 * Built on `@tanstack/query-core`: a {@link QueryClient} owns the content
 * bytes (one query per `(workspace, path)`, structured keys, in-flight
 * dedup + cancellation), while a thin subscription shim maintains the
 * string-keyed `subscribe` / `getKeyVersion` contract the platform
 * runtimes (`bind-runtime`, reactive trackers) consume, with an
 * optional `setScheduler` hook to defer notification flushes out of React
 * render.
 *
 * Server-side change detection is hash-based polling against
 * `workspaceStatus`: only when a dataset's hash moves do we issue a full
 * content fetch. Writes are optimistic and **serialized per key** —
 * concurrent writes to one dataset apply their bytes synchronously
 * (latest wins) but hit the server in order, and a failure only rolls
 * back to the last server-confirmed baseline when no later write has
 * taken ownership of the key. A write also cancels any in-flight content
 * fetch for its key so a stale fetch can never clobber the optimistic
 * bytes, and poll-driven fetch results are discarded when a write
 * supersedes them mid-flight (write-epoch guard).
 *
 * A workspace's poll runs at the interval its watchers asked for while what
 * it shows changes, and backs off once nothing has — the interval doubling
 * with each poll that sees no change, to 5 s — so a screen left open costs
 * the server a poll every few seconds, not every second. A poll that sees a
 * change, and the viewer acting — a write, a run launched, a refresh, a new
 * watch — bring it back to its interval. The intervals are the cache's
 * configuration ({@link ReactiveDatasetCacheConfig.pollIntervalMs},
 * {@link ReactiveDatasetCacheConfig.pollBackoffMs}), which a watch may
 * shorten. While the page is hidden — its tab in the background — no
 * workspace is polled at all; shown again, each is polled at once and at its
 * interval. A poll asks conditionally: it sends the tag the last answer
 * carried, and a server that still holds that status answers nothing, which
 * costs it a read of the workspace's revision; every half minute it asks
 * unconditionally, since the tag does not name the runner's view of an
 * execution recorded running, and so does the poll after a content fetch
 * failed, a new watch or a refresh, so nothing a conditional answer would
 * leave as it is stays so.
 *
 * Independent from `@tanstack/react-query`. Other hooks in this package
 * (status / repos) use TanStack's React layer on their own keys; this
 * cache shares only the framework-agnostic core.
 *
 * @packageDocumentation
 */

import { CancelledError, QueryClient } from "@tanstack/query-core";
import { variant } from "@elaraai/east";
import {
    datasetGet,
    datasetSet,
    dataflowExecuteLaunch,
    datasetList as e3DatasetList,
    datasetListAt,
    workspaceStatusSince,
    pollRequestOptions,
    notSent,
    ApiError,
    type DatasetStatusInfo,
    type RequestOptions,
} from "@elaraai/e3-api-client";
import { linesAway, linesHear } from "./record-lines.js";
import type { TreePath, DatasetStatus as PlatformDatasetStatus } from "@elaraai/e3-types";

/**
 * Timer abstraction the cache uses for periodic polling. Exists so
 * tests can drive the poll loop deterministically with a fake clock
 * instead of `setInterval` real-time.
 */
export interface Clock {
    /** Schedule `fn` to run every `ms` milliseconds. Returns a handle
     *  whose `clear()` cancels future invocations. */
    setInterval(fn: () => void, ms: number): { clear(): void };
    /** The time now, in milliseconds, by which the cache ages its last full
     *  status answer; `Date.now()` when absent. */
    now?(): number;
}

/** Default {@link Clock} backed by `globalThis.setInterval`. */
export const realClock: Clock = {
    setInterval(fn, ms) {
        const id = setInterval(fn, ms);
        return { clear: () => clearInterval(id) };
    },
    now: () => Date.now(),
};

/**
 * Whether the page is hidden — its tab in the background, or its window
 * minimized — and when that changes: what the cache stops its polls on.
 * Exists so tests can hide and show a page deterministically; the default
 * reads the document.
 */
export interface Visibility {
    /** Whether the page is hidden */
    readonly hidden: boolean;
    /** Calls `fn` whenever `hidden` changes. Returns what stops the calls. */
    onChange(fn: () => void): () => void;
}

/** Default {@link Visibility}: the document's, and never hidden where there
 *  is no document. */
export const documentVisibility: Visibility = {
    get hidden() {
        return typeof document !== "undefined" && document.visibilityState === "hidden";
    },
    onChange(fn) {
        if (typeof document === "undefined") return () => undefined;
        document.addEventListener("visibilitychange", fn);
        return () => document.removeEventListener("visibilitychange", fn);
    },
};

/** The interval a workspace is polled at unless configured or asked
 *  otherwise: every second while what the poll shows changes. */
export const DEFAULT_POLL_INTERVAL_MS = 1000;

/** The longest a workspace's poll backs off to while nothing it shows
 *  changes, unless configured or asked otherwise: 5 s. A watcher that asked
 *  for a longer interval keeps it. */
export const DEFAULT_POLL_BACKOFF_MS = 5000;

/**
 * How long a poll keeps asking conditionally — sending the tag of its last
 * full answer — before it asks for the status in full again: half a minute.
 * The tag names what the workspace stores, not the runner's view of an
 * execution recorded running, so a runner that died shows as stale within
 * this long.
 */
export const STATUS_UNCHANGED_MAX_MS = 30_000;

/**
 * Adapter the cache uses for every server round-trip. Exists so tests
 * (and any non-e3 host) can inject a synthetic implementation; the
 * default wraps the `@elaraai/e3-api-client` module-level functions.
 *
 * The cache passes its own `apiUrl` / `repo` / request options to the
 * adapter only via the {@link createDefaultDatasetApi} factory — the
 * adapter itself doesn't see those values, so tests don't need to
 * scaffold dummy URLs.
 */
export interface DatasetApi {
    /** Fetch a dataset's content. `hash` is the server's content hash
     *  when it exposes one (`null` otherwise) — the cache records it so
     *  the next status poll doesn't refetch content it already has. */
    get(workspace: string, path: TreePath): Promise<{ data: Uint8Array; hash: string | null }>;
    set(workspace: string, path: TreePath, value: Uint8Array): Promise<void>;
    launchDataflow(workspace: string): Promise<void>;
    listRoot(workspace: string): Promise<string[]>;
    listAt(workspace: string, path: TreePath): Promise<string[]>;
    /**
     * A workspace's status, for the datasets `paths` names: the answer holds
     * those of them the workspace has, each with its hash and status. Every
     * dataset when omitted. The cache's poll names what it watches.
     *
     * Asked conditionally, with the `etag` the last answer carried, it is
     * `null` when the status that answer gave is current. An answer carries
     * its tag when the server names one; the cache asks unconditionally
     * after an answer without one.
     */
    workspaceStatus(
        workspace: string,
        paths?: readonly TreePath[],
        etag?: string,
    ): Promise<{ datasets: DatasetStatusInfo[]; etag?: string | null } | null>;
}

/**
 * Build the default {@link DatasetApi} that talks to a real e3 server
 * via `@elaraai/e3-api-client`. Tests typically construct a
 * hand-rolled adapter instead.
 *
 * @param apiUrl - Base URL of the e3 API server
 * @param repo - Repository name
 * @param getOptions - Reads the current request options — the token, and the
 *   `fetch` requests go through — so a rotated one is used at once
 * @returns The adapter
 */
export function createDefaultDatasetApi(
    apiUrl: string,
    repo: string,
    getOptions: () => RequestOptions,
): DatasetApi {
    return {
        async get(workspace, path) {
            const result = await datasetGet(apiUrl, repo, workspace, path, getOptions());
            return { data: result.data, hash: result.hash ?? null };
        },
        async set(workspace, path, value) {
            await datasetSet(apiUrl, repo, workspace, path, value, getOptions());
        },
        async launchDataflow(workspace) {
            await dataflowExecuteLaunch(apiUrl, repo, workspace, {}, getOptions());
        },
        async listRoot(workspace) {
            return e3DatasetList(apiUrl, repo, workspace, getOptions());
        },
        async listAt(workspace, path) {
            return datasetListAt(apiUrl, repo, workspace, path, getOptions());
        },
        async workspaceStatus(workspace, paths, etag) {
            // A poll: its next poll is its retry, so it makes one attempt. The page's Saves hear from it where their records are.
            try {
                const answer = await workspaceStatusSince(
                    apiUrl, repo, workspace, etag ?? null, pollRequestOptions(getOptions()), paths === undefined ? {} : { paths },
                );
                linesHear(apiUrl, repo, workspace, paths, answer?.status.records);
                return answer === null ? null : { datasets: answer.status.datasets, etag: answer.etag };
            } catch (error) { linesAway(apiUrl, repo, workspace); throw error; }
        },
    };
}

/**
 * Configuration for the {@link ReactiveDatasetCache}.
 *
 * Strictly cache-internal — credentials and server identity (apiUrl,
 * repo, token) live in the {@link E3Config} context exposed by
 * `<E3Provider>`. The cache talks to the server only via the injected
 * {@link DatasetApi} adapter, so it has no opinion on transport.
 *
 * @property workspace - The workspace this cache instance renders
 *  against. Used by `Data.bind` to scope cache keys; consumed by
 *  bind-runtime and the renderers via `getConfig().workspace`.
 */
export interface ReactiveDatasetCacheConfig {
    workspace?: string;
    /**
     * The interval a workspace is polled at while what the poll shows
     * changes, in milliseconds, unless a watch asks for a shorter one.
     *
     * @defaultValue 1000
     */
    pollIntervalMs?: number;
    /**
     * The longest a workspace's poll backs off to while nothing it shows
     * changes, in milliseconds, unless a watch asks for a shorter one.
     *
     * @defaultValue 5000
     */
    pollBackoffMs?: number;
}

/**
 * Interface for the ReactiveDatasetCache.
 */
export interface ReactiveDatasetCacheInterface {
    /** Read a cached dataset value synchronously */
    read(workspace: string, path: TreePath): Uint8Array | undefined;
    /** Check if a dataset is cached */
    has(workspace: string, path: TreePath): boolean;
    /**
     * Get the platform status of a dataset — `unset` | `stale` | `up-to-date`.
     * Returns `unset` if we don't know yet (status hasn't been polled).
     * `write()` flips the local entry to `stale` immediately (optimistic).
     * The next poll updates from the server's authoritative status.
     */
    getStatus(workspace: string, path: TreePath): PlatformDatasetStatus;
    /** Write a dataset value (async - mutates remotely) */
    write(workspace: string, path: TreePath, value: Uint8Array): Promise<void>;
    /**
     * Write a dataset value AND launch a dataflow execution to propagate the
     * change to downstream tasks. Use when a single user action both mutates
     * input data and should trigger downstream recomputation (e.g. a Slider's
     * `onChangeEnd`). Use plain `write` for high-frequency optimistic updates
     * that you don't want to drive the dataflow on every tick.
     */
    writeAndStart(workspace: string, path: TreePath, value: Uint8Array): Promise<void>;
    /**
     * Launch a workspace dataflow run WITHOUT writing anything first, so
     * downstream tasks recompute against the current dataset state. This is the
     * standalone half of {@link writeAndStart} — use it after an out-of-band
     * mutation (e.g. a record commit) or to drive an explicit "Run" affordance.
     * Fire-and-await: resolves once the server accepts the request, not when
     * the dataflow finishes.
     */
    launchDataflow(workspace: string): Promise<void>;
    /** Preload a dataset into cache */
    preload(workspace: string, path: TreePath): Promise<void>;
    /** List fields at a path */
    list(workspace: string, path: TreePath): Promise<string[]>;
    /**
     * Poll a dataset, for one watcher. Each call is paired with one
     * {@link clearRefetchInterval}: a path two views watch stays polled until
     * both have cleared it.
     *
     * @remarks
     * The workspace's poll runs at the shortest interval its watchers asked
     * for while what it shows changes, backing off to the shortest backoff
     * they asked for once nothing has; a new watch, like the viewer's other
     * acts, brings it back to its interval. While the page is hidden nothing
     * is polled: shown again, the workspace is polled at once.
     *
     * @param workspace - The workspace
     * @param path - The dataset's path
     * @param intervalMs - The poll's interval while what it shows changes;
     *   the cache's {@link ReactiveDatasetCacheConfig.pollIntervalMs} when
     *   omitted
     * @param backoffMs - The longest the poll backs off to; the cache's
     *   {@link ReactiveDatasetCacheConfig.pollBackoffMs} when omitted
     */
    setRefetchInterval(workspace: string, path: TreePath, intervalMs?: number, backoffMs?: number): void;
    /**
     * Stop polling a dataset for one watcher registered with
     * {@link setRefetchInterval}. The path stops being polled once its last
     * watcher clears it, and the workspace's shared poller once its last path
     * goes — without this, a long-lived session accumulates watched paths (and
     * network traffic) forever.
     */
    clearRefetchInterval(workspace: string, path: TreePath): void;
    /**
     * Follow a dataset's content hash without fetching its content — what a
     * paged source follows its dataset by.
     *
     * @remarks
     * The path joins its workspace's status poll, started at `intervalMs` when
     * nothing else polls the workspace. `onHash` is called with the hash a
     * poll reports whenever it differs from the one this watch holds — the
     * last it was told, or the one its watcher last said it holds
     * ({@link hashHeld}) — (`null` while the dataset has no value), the first
     * poll after the watch starts included. The dataset's content is never
     * fetched.
     *
     * @param workspace - The workspace
     * @param path - The dataset's path
     * @param onHash - Called with each new hash
     * @param intervalMs - The poll's interval, when this watch starts it or
     *   asks for a shorter one: the poll backs off from it while nothing
     *   changes, as every poll does; the cache's
     *   {@link ReactiveDatasetCacheConfig.pollIntervalMs} when omitted
     * @param backoffMs - The longest the poll backs off to, when this watch
     *   asks for a shorter one; the cache's
     *   {@link ReactiveDatasetCacheConfig.pollBackoffMs} when omitted
     * @returns A function that stops the watch; the poller stops once nothing
     *   watches the workspace
     */
    watchHash(
        workspace: string,
        path: TreePath,
        onHash: (hash: string | null) => void,
        intervalMs?: number,
        backoffMs?: number,
    ): () => void;
    /**
     * A watcher of a dataset's hash says which hash it holds now, by evidence
     * of its own: a write's answer naming the state it committed, a read
     * refused that names the dataset's state. The watch is told of the
     * dataset's hash where it differs from that one, by the first poll
     * started from here on — a poll in flight may have read before the
     * evidence, and says nothing to this watcher — which is asked in full,
     * and soon. Without it the watch compares each poll's hash with the last
     * it told: a watcher put at a state the dataset has since left, where the
     * dataset's hash is the one last told, would hear nothing more, and hold
     * that state until the dataset next changed.
     *
     * @param workspace - The workspace
     * @param path - The dataset's path
     * @param onHash - The watcher, as {@link watchHash} was given it
     * @param hash - The hash it holds now, `null` for no value
     */
    hashHeld(workspace: string, path: TreePath, onHash: (hash: string | null) => void, hash: string | null): void;
    /**
     * Force one immediate workspace-status poll, reconciling every watched
     * path's content against the server (hash-gated; only changed datasets
     * refetch). Use after an out-of-band server mutation (e.g. a record
     * mutation commit) so a watched dataset picks up the new bytes without
     * waiting for the standing poll interval. A poll already in flight may
     * have read the status before the mutation, so the refresh polls again
     * once it settles. The poll goes back to its interval, as for any act of
     * the viewer's. No-op if the workspace has no active poller.
     * Fire-and-forget; resolves when the refresh's poll settles.
     */
    refresh(workspace: string): Promise<void>;
    /**
     * A mark of a workspace's status polls as they stand now: a poll started
     * after it reads the workspace's status after it.
     *
     * @remarks
     * With {@link confirmedSince}, what says that the content the cache holds
     * of a dataset is the dataset's own as of a read made since some moment —
     * since a record's commit was answered, say, which the content then holds.
     * A hash alone cannot say so: it names content, and a dataset put back as
     * it was is under the hash it had before.
     *
     * @param workspace - The workspace
     * @returns The mark
     */
    pollMark(workspace: string): number;
    /**
     * Whether a status poll started since a mark has found the content the
     * cache holds of a dataset to be the dataset's: fetched by that poll, or
     * held already under the hash it read.
     *
     * @param workspace - The workspace
     * @param path - The dataset's path, one whose content the cache polls
     * @param mark - A mark {@link pollMark} gave
     * @returns Whether one has
     * @throws While none has, the host's own no to the workspace's polls, in its
     *   words — to somebody who may not open it any more, say — from then until
     *   a poll gets through. A lost connection, or a server that failed, is none.
     *   The readers of the paths polled are told as it comes and as it goes
     */
    confirmedSince(workspace: string, path: TreePath, mark: number): boolean;
    /**
     * The moment a status poll started since a mark finds the content the
     * cache holds of a dataset to be the dataset's ({@link confirmedSince}).
     * A dataset put back as it was is found so with no change to tell anyone
     * of, so whoever waits on one is told here.
     *
     * @param workspace - The workspace
     * @param path - The dataset's path
     * @param mark - A mark {@link pollMark} gave
     * @returns A promise settled at that moment — at once, where a poll has
     *   found it so already; `undefined` for a dataset whose content no poll
     *   of the cache reconciles: one never watched, or held only as it was
     *   written here
     */
    confirmed(workspace: string, path: TreePath, mark: number): Promise<void> | undefined;
    /**
     * Whether a status poll started since a mark has read the hash of a
     * dataset whose hash the cache follows ({@link watchHash}), every watcher
     * of it holding that hash from then: told it, or holding it already. What
     * says that the revision a paged source is pinned to is the dataset's as
     * of a read made since some moment — a record's commit being answered —
     * as {@link confirmedSince} says it of content.
     *
     * @param workspace - The workspace
     * @param path - The dataset's path
     * @param mark - A mark {@link pollMark} gave
     * @returns Whether one has
     * @throws The host's own no, as {@link confirmedSince} does
     */
    hashReadSince(workspace: string, path: TreePath, mark: number): boolean;
    /**
     * The moment a status poll started since a mark has read the hash of a
     * dataset whose hash the cache follows ({@link hashReadSince}). A dataset
     * whose hash is as its watchers hold it is read so with nothing to tell
     * them, so whoever waits on one is told here.
     *
     * @param workspace - The workspace
     * @param path - The dataset's path
     * @param mark - A mark {@link pollMark} gave
     * @returns A promise settled at that moment — at once, where a poll has
     *   read it so already; `undefined` for a dataset whose hash no watch follows
     */
    hashRead(workspace: string, path: TreePath, mark: number): Promise<void> | undefined;
    /** Subscribe to changes on a specific key */
    subscribe(key: string, callback: () => void): () => void;
    /** Subscribe to all changes */
    subscribe(callback: () => void): () => void;
    /** Subscribe to non-empty workspace status updates (ETag moved — includes deployments). */
    onStatusChange?(workspace: string, listener: () => void): () => void;
    /** Get global snapshot version */
    getSnapshot(): number;
    /** Get version for a specific key */
    getKeyVersion(key: string): number;
    /** Set notification scheduler */
    setScheduler(scheduler: ((notify: () => void) => void) | undefined): void;
    /** Batch multiple operations */
    batch<T>(fn: () => T): T;
    /** Get the configuration */
    getConfig(): ReactiveDatasetCacheConfig;
    /** Clean up resources */
    destroy(): void;
}

/**
 * Convert a dataset path to a string key for caching.
 *
 * @remarks
 * Dot-joined to match the server's own path encoding (workspaceStatus
 * reports `.a.b` paths) — field names containing `.` are ambiguous at
 * the e3 wire level itself, so the cache doesn't try to out-encode it.
 */
export function datasetPathToString(path: TreePath): string {
    return path.map(p => p.value).join(".");
}

/**
 * Create a cache key from workspace and path.
 */
export function datasetCacheKey(workspace: string, path: TreePath): string {
    const pathStr = datasetPathToString(path);
    return pathStr ? `${workspace}.${pathStr}` : workspace;
}

/** The last server-confirmed state of a key, captured when its write
 *  pipeline goes idle → busy; failures roll back to this. */
interface WriteBaseline {
    value: Uint8Array | undefined;
    /** `undefined` = hash unknown (entry absent); `null` = known-absent. */
    hash: string | null | undefined;
    status: PlatformDatasetStatus | undefined;
}

/**
 * ReactiveDatasetCache manages dataset caching and reactivity.
 *
 * @remarks
 * Content bytes live in a `@tanstack/query-core` {@link QueryClient}
 * (structured query keys, fetch dedup + cancellation); statuses, content
 * hashes, write pipelines, the workspace-status poll loop, and the
 * string-keyed subscription shim are cache-owned. See the module remarks
 * for the write/poll race rules.
 *
 * This differs from raw `@elaraai/e3-api-client` dataset functions which
 * are for direct API calls without reactive binding or caching.
 */
export class ReactiveDatasetCache implements ReactiveDatasetCacheInterface {
    private destroyed = false;
    private api: DatasetApi;
    private config: {
        workspace: string | undefined;
        pollIntervalMs: number | undefined;
        pollBackoffMs: number | undefined;
    };

    // Content store — one query per (workspace, path). `staleTime` and
    // `gcTime` are Infinity: content only changes when the hash-poll says
    // so (we invalidate explicitly), and the platform closures need
    // synchronous reads of everything ever loaded (no observer-based GC).
    private readonly client: QueryClient;

    // Listeners notified whenever a workspace's status poll sees a non-304 update.
    private readonly statusChangeListeners = new Map<string, Set<() => void>>();

    // Hash tracking for efficient change detection.
    // Maps cache key -> last known e3 content hash (`null` = known-absent).
    private knownHashes: Map<string, string | null> = new Map();

    // Per-key platform status (unset | stale | up-to-date). Defaults to
    // unset until either a poll returns a server status or a local write
    // optimistically marks it stale.
    private statuses: Map<string, PlatformDatasetStatus> = new Map();

    // Write pipeline (per key): writes apply optimistically + synchronously
    // (latest wins) but reach the server serialized, and only the newest
    // failed write rolls back — to the last server-confirmed baseline.
    // The epoch also discards poll-driven fetch results that a write
    // superseded mid-flight.
    private writeEpochs: Map<string, number> = new Map();
    private writeChains: Map<string, Promise<void>> = new Map();
    private writeBaselines: Map<string, WriteBaseline> = new Map();
    private pendingWriteCounts: Map<string, number> = new Map();

    // Subscription management
    private keySubscribers: Map<string, Set<() => void>> = new Map();
    private globalSubscribers: Set<() => void> = new Set();

    // Version tracking for useSyncExternalStore
    private version: number = 0;
    private keyVersions: Map<string, number> = new Map();

    // Workspace status polling — groups subscriptions by workspace for
    // efficiency. Each entry holds the active interval handle from the
    // injected {@link Clock} so tests can drive ticking deterministically
    // (none while the page is hidden), and each polled path with how many
    // watchers poll it. `intervalMs` is the shortest interval asked for,
    // `backoffMs` the shortest backoff, and `currentMs` the one the timer
    // runs at: `intervalMs` while what the poll shows changes, backing off to
    // `backoffMs` once nothing has. `last` is the tag of the last full answer,
    // the paths it covered, when it came and which of the workspace's polls
    // it answered: what the next poll asks conditionally with.
    private workspacePollers: Map<string, {
        intervalMs: number;
        backoffMs: number;
        currentMs: number;
        paths: Map<string, number>;
        handle: { clear(): void } | null;
        last: { etag: string; paths: string; at: number; poll: number } | null;
    }> = new Map();
    private readonly clock: Clock;
    private readonly visibility: Visibility;
    /** Whether the page is hidden, as last seen: no workspace is polled while it is */
    private hidden: boolean;
    /** Stops the watch on the page's visibility */
    private readonly unwatchVisibility: () => void;

    // In-flight poll dedup — concurrent callers (interval tick + a
    // post-write trigger) share a single round-trip rather than racing.
    private inFlightPolls: Map<string, Promise<void>> = new Map();
    /**
     * How many refreshes each workspace has been asked for: a poll in flight as one is asked for was overtaken by it —
     * it may have read the status before what the refresh was asked for — and tells no hash watch what it read
     * ({@link ReactiveDatasetCache.refresh}).
     */
    private refreshesAsked: Map<string, number> = new Map();
    /** How many status polls each workspace has started: what {@link ReactiveDatasetCache.pollMark} gives. */
    private pollsStarted: Map<string, number> = new Map();
    /** The last poll, by its number among its workspace's, that found each key's held content to be its dataset's. */
    private confirmedAt: Map<string, number> = new Map();
    /** Who waits to hear a key's content found its dataset's by a poll started since a mark ({@link ReactiveDatasetCache.confirmed}). */
    private confirmWaits: Map<string, { readonly mark: number; readonly settle: () => void }[]> = new Map();
    /** The last poll, by its number among its workspace's, that read each watched key's hash, its watchers holding that hash from then. */
    private hashReadAt: Map<string, number> = new Map();
    /** Who waits to hear a watched key's hash read by a poll started since a mark ({@link ReactiveDatasetCache.hashRead}). */
    private hashReadWaits: Map<string, { readonly mark: number; readonly settle: () => void }[]> = new Map();
    /** The host's no to each workspace's polls, while it stands: what its readers are thrown ({@link ReactiveDatasetCache.confirmedSince}). */
    private refusals: Map<string, string> = new Map();

    // Hash-only watches, by workspace and path: each callback with the hash it
    // holds — the last it was told, or the one its watcher last said it holds
    // by evidence of its own — and how many of the workspace's polls had
    // started as it last said so. A watched path rides its workspace's poll,
    // but its content is never fetched — a paged source reads windows, never
    // the value.
    private hashWatches: Map<string, Map<string, Map<(hash: string | null) => void, { told: string | null | undefined; since: number }>>> = new Map();

    // Batching
    private batchDepth: number = 0;
    private changedKeys: Set<string> = new Set();

    // Scheduler for deferred notifications
    private scheduler: ((notify: () => void) => void) | undefined;
    private flushScheduled = false;

    /**
     * @param config - The cache's configuration: its workspace, and the
     *   intervals its polls run at
     * @param api - What every server round-trip goes through
     * @param clock - What the polls are timed by; the real clock unless given
     * @param visibility - Whether the page is hidden, on which the polls
     *   stop; the document's unless given
     */
    constructor(config: ReactiveDatasetCacheConfig, api: DatasetApi, clock: Clock = realClock, visibility: Visibility = documentVisibility) {
        this.config = { workspace: config.workspace, pollIntervalMs: config.pollIntervalMs, pollBackoffMs: config.pollBackoffMs };
        this.api = api;
        this.clock = clock;
        this.visibility = visibility;
        this.hidden = visibility.hidden;
        this.unwatchVisibility = visibility.onChange(() => this.onVisibilityChange());
        this.client = new QueryClient({
            defaultOptions: {
                queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
            },
        });
        this.client.mount();
    }

    /** Structured query key for a dataset's content. */
    private contentKey(workspace: string, path: TreePath): readonly unknown[] {
        return ["dataset", workspace, ...path.map(p => p.value)];
    }

    /**
     * Read the cache's own configuration. Server identity (apiUrl,
     * repo, token) is NOT here — read it from `<E3Provider>` via
     * `useE3Config()` instead.
     */
    getConfig(): ReactiveDatasetCacheConfig {
        return {
            ...(this.config.workspace !== undefined && { workspace: this.config.workspace }),
            ...(this.config.pollIntervalMs !== undefined && { pollIntervalMs: this.config.pollIntervalMs }),
            ...(this.config.pollBackoffMs !== undefined && { pollBackoffMs: this.config.pollBackoffMs }),
        };
    }

    /** The interval a workspace is polled at unless a watch asks for a shorter one. */
    private get pollIntervalMs(): number {
        return this.config.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    }

    /** The longest a workspace's poll backs off to unless a watch asks for a shorter one. */
    private get pollBackoffMs(): number {
        return this.config.pollBackoffMs ?? DEFAULT_POLL_BACKOFF_MS;
    }

    /** The time now, by the cache's clock. */
    private now(): number {
        return this.clock.now?.() ?? Date.now();
    }

    /**
     * Read a dataset value synchronously from cache.
     */
    read(workspace: string, path: TreePath): Uint8Array | undefined {
        return this.client.getQueryData<Uint8Array>(this.contentKey(workspace, path));
    }

    /**
     * Check if a dataset is cached.
     */
    has(workspace: string, path: TreePath): boolean {
        return this.read(workspace, path) !== undefined;
    }

    /**
     * Get the platform status of a dataset. Defaults to `unset` until the
     * first poll returns a server status.
     */
    getStatus(workspace: string, path: TreePath): PlatformDatasetStatus {
        const key = datasetCacheKey(workspace, path);
        return this.statuses.get(key) ?? variant('unset', null);
    }

    /**
     * Write a dataset value (async - mutates remotely).
     *
     * @remarks
     * Optimistic and synchronous: the bytes are readable via {@link read}
     * before this method's first await. Concurrent writes to the same key
     * are serialized server-side (issue order preserved); on failure, only
     * the newest write rolls the key back — to the last server-confirmed
     * baseline, not to a possibly-superseded optimistic intermediate.
     */
    write(workspace: string, path: TreePath, value: Uint8Array): Promise<void> {
        if (this.destroyed) return Promise.resolve();
        // The viewer acted: what the workspace's poll shows is about to change.
        this.pollSoon(workspace);
        const key = datasetCacheKey(workspace, path);
        const queryKey = this.contentKey(workspace, path);

        // Abort any in-flight content fetch for this key NOW — a stale
        // fetch result must never apply over the optimistic bytes. (The
        // returned promise only awaits teardown; the abort is immediate.)
        void this.client.cancelQueries({ queryKey, exact: true });

        // Baseline = last server-confirmed state, captured when this key's
        // write pipeline goes idle → busy.
        const pendingCount = this.pendingWriteCounts.get(key) ?? 0;
        if (pendingCount === 0) {
            this.writeBaselines.set(key, {
                value: this.client.getQueryData<Uint8Array>(queryKey),
                hash: this.knownHashes.has(key) ? this.knownHashes.get(key) : undefined,
                status: this.statuses.get(key),
            });
        }
        this.pendingWriteCounts.set(key, pendingCount + 1);
        const myEpoch = (this.writeEpochs.get(key) ?? 0) + 1;
        this.writeEpochs.set(key, myEpoch);

        // Optimistic update — bytes go into the cache synchronously,
        // status flips to `stale` until the server confirms.
        this.client.setQueryData(queryKey, value);
        this.knownHashes.delete(key);
        this.statuses.set(key, variant('stale', null));
        this.notifyChange(key);

        // Server set, serialized after any earlier writes to this key.
        const prevTail = this.writeChains.get(key) ?? Promise.resolve();
        const run = prevTail.then(async () => {
            try {
                await this.api.set(workspace, path, value);
                if (this.destroyed) return;

                // Confirmed — this value is the new rollback baseline for
                // any still-pending later writes.
                this.writeBaselines.set(key, {
                    value,
                    hash: undefined,
                    status: variant('stale', null),
                });

                // Refresh the hash + authoritative status.
                void this.refresh(workspace);
            } catch (error) {
                // Roll back only if no later write owns the key's state.
                if (!this.destroyed && this.writeEpochs.get(key) === myEpoch) {
                    const baseline = this.writeBaselines.get(key);
                    if (baseline?.value !== undefined) {
                        this.client.setQueryData(queryKey, baseline.value);
                    } else {
                        this.client.removeQueries({ queryKey, exact: true });
                    }
                    if (baseline?.hash !== undefined) {
                        this.knownHashes.set(key, baseline.hash);
                    } else {
                        this.knownHashes.delete(key);
                    }
                    if (baseline?.status !== undefined) {
                        this.statuses.set(key, baseline.status);
                    } else {
                        this.statuses.delete(key);
                    }
                    this.notifyChange(key);
                }
                throw error;
            } finally {
                const remaining = (this.pendingWriteCounts.get(key) ?? 1) - 1;
                if (remaining <= 0) {
                    this.pendingWriteCounts.delete(key);
                    this.writeBaselines.delete(key);
                } else {
                    this.pendingWriteCounts.set(key, remaining);
                }
            }
        });
        // The chain tail must never reject (later writes chain onto it).
        this.writeChains.set(key, run.then(() => undefined, () => undefined));
        return run;
    }

    /**
     * Write a dataset value AND launch a workspace dataflow run so downstream
     * tasks pick up the change. The launch is fire-and-await: it returns once
     * the server has accepted the request (not when the dataflow finishes).
     * Polling continues to surface live status as tasks complete.
     */
    async writeAndStart(workspace: string, path: TreePath, value: Uint8Array): Promise<void> {
        await this.write(workspace, path, value);
        if (this.destroyed) return;
        await this.api.launchDataflow(workspace);
    }

    /**
     * Launch a workspace dataflow run without writing first. The standalone
     * half of {@link writeAndStart}; see the interface doc for semantics.
     */
    async launchDataflow(workspace: string): Promise<void> {
        if (this.destroyed) return;
        this.pollSoon(workspace);
        await this.api.launchDataflow(workspace);
    }

    /**
     * Preload a dataset into cache. Concurrent preloads of the same key
     * share one fetch (query-core dedup); a write racing the fetch cancels
     * it, so a preload can never clobber optimistic bytes.
     */
    async preload(workspace: string, path: TreePath): Promise<void> {
        if (this.destroyed) return;
        const key = datasetCacheKey(workspace, path);
        const queryKey = this.contentKey(workspace, path);

        // Already cached (including optimistically) — nothing to do.
        if (this.client.getQueryData(queryKey) !== undefined) return;

        let fetchedHash: string | null = null;
        try {
            await this.client.fetchQuery({
                queryKey,
                queryFn: async () => {
                    const result = await this.api.get(workspace, path);
                    fetchedHash = result.hash;
                    return result.data;
                },
            });
        } catch (error) {
            // A write cancelled the fetch — its optimistic bytes win.
            if (isCancelledError(error)) return;
            // An unassigned dataset is the `unset` status, not a failure: leave it
            // uncached so getStatus()→unset and has()→false, and the surface renders
            // its own loading/empty branch (Data.bind(...).status()/.has()) instead of
            // the whole tree crashing. A later status poll flips it once the producing
            // task computes it. (Matches BoundValue's {unset, stale, up-to-date}.)
            if (isDatasetUnassignedError(error)) {
                this.statuses.set(key, variant("unset", null));
                this.notifyChange(key);
                return;
            }
            throw error;
        }
        if (this.destroyed) {
            this.client.removeQueries({ queryKey, exact: true });
            return;
        }
        // Record the content hash so the next status poll doesn't refetch
        // bytes we already hold.
        this.knownHashes.set(key, fetchedHash);
        this.notifyChange(key);
    }

    /**
     * List fields at a path. Empty path lists workspace root.
     */
    list(workspace: string, path: TreePath): Promise<string[]> {
        return path.length === 0
            ? this.api.listRoot(workspace)
            : this.api.listAt(workspace, path);
    }

    /**
     * Set refetch interval for a dataset (polling).
     *
     * @remarks
     * Uses hash-based change detection for efficiency:
     * 1. Polls workspaceStatus to get dataset hashes (lightweight)
     * 2. Compares hashes to detect changes
     * 3. Only fetches full content when hash changes
     *
     * Multiple subscriptions to the same workspace share a single poller,
     * at the shortest interval any asked for, which backs off while nothing
     * it shows changes; a new watch brings it back to that interval.
     * Pair each call with one {@link clearRefetchInterval} on unmount so the
     * poller can stop when nothing is watching.
     */
    setRefetchInterval(workspace: string, path: TreePath, intervalMs: number = this.pollIntervalMs, backoffMs: number = this.pollBackoffMs): void {
        const pathStr = datasetPathToString(path);
        const poller = this.workspacePollers.get(workspace);

        if (poller) {
            poller.paths.set(pathStr, (poller.paths.get(pathStr) ?? 0) + 1);
            poller.intervalMs = Math.min(poller.intervalMs, intervalMs);
            poller.backoffMs = Math.min(poller.backoffMs, backoffMs);
            // A new watcher is answered in full: a path watched already may
            // hold content a fetch failed, which a poll the server answers
            // nothing to would leave as it is.
            poller.last = null;
            this.pollSoon(workspace);
        } else {
            this.startPoller(workspace, intervalMs, backoffMs, new Map([[pathStr, 1]]));
        }
    }

    /**
     * Starts a workspace's poller: its timer, unless the page is hidden, and
     * an immediate poll. The poll's promise is floated — the dedup map
     * handles concurrency, and errors are logged.
     */
    private startPoller(workspace: string, intervalMs: number, backoffMs: number, paths: Map<string, number>): void {
        this.workspacePollers.set(workspace, {
            intervalMs,
            backoffMs,
            currentMs: intervalMs,
            paths,
            handle: this.hidden ? null : this.clock.setInterval(() => this.pollWorkspaceStatus(workspace), intervalMs),
            last: null,
        });
        if (!this.hidden) void this.pollWorkspaceStatus(workspace);
    }

    /**
     * Stops every workspace's timer as the page is hidden, keeping what each
     * poller watches; and as it is shown, polls every workspace at once and
     * at its interval again.
     */
    private onVisibilityChange(): void {
        const hidden = this.visibility.hidden;
        if (this.destroyed || hidden === this.hidden) return;
        this.hidden = hidden;
        for (const [workspace, poller] of this.workspacePollers) {
            poller.handle?.clear();
            poller.handle = null;
            if (hidden) continue;
            poller.currentMs = poller.intervalMs;
            poller.handle = this.clock.setInterval(() => this.pollWorkspaceStatus(workspace), poller.intervalMs);
            void this.pollWorkspaceStatus(workspace);
        }
    }

    /**
     * Stop polling a dataset for one watcher; the path goes when its last
     * watcher clears it, and the workspace poller is torn down when its last
     * path goes.
     */
    clearRefetchInterval(workspace: string, path: TreePath): void {
        const poller = this.workspacePollers.get(workspace);
        if (!poller) return;
        const pathStr = datasetPathToString(path);
        const watchers = (poller.paths.get(pathStr) ?? 0) - 1;
        if (watchers > 0) {
            poller.paths.set(pathStr, watchers);
            return;
        }
        poller.paths.delete(pathStr);
        this.stopIdlePoller(workspace);
    }

    /**
     * Follow a dataset's content hash without fetching its content; see the
     * interface doc.
     */
    watchHash(
        workspace: string,
        path: TreePath,
        onHash: (hash: string | null) => void,
        intervalMs: number = this.pollIntervalMs,
        backoffMs: number = this.pollBackoffMs,
    ): () => void {
        const pathStr = datasetPathToString(path);
        let byPath = this.hashWatches.get(workspace);
        if (!byPath) {
            byPath = new Map();
            this.hashWatches.set(workspace, byPath);
        }
        let callbacks = byPath.get(pathStr);
        if (!callbacks) {
            callbacks = new Map();
            byPath.set(pathStr, callbacks);
        }
        callbacks.set(onHash, { told: undefined, since: 0 });

        const poller = this.workspacePollers.get(workspace);
        if (!poller) {
            this.startPoller(workspace, intervalMs, backoffMs, new Map());
        } else {
            poller.intervalMs = Math.min(poller.intervalMs, intervalMs);
            poller.backoffMs = Math.min(poller.backoffMs, backoffMs);
            // The watch is told its first hash by a full answer, which a poll
            // the server answers nothing to is not.
            poller.last = null;
            this.pollSoon(workspace);
        }

        return () => {
            const watched = this.hashWatches.get(workspace);
            const set = watched?.get(pathStr);
            if (!watched || !set) return;
            set.delete(onHash);
            if (set.size === 0) watched.delete(pathStr);
            if (watched.size === 0) this.hashWatches.delete(workspace);
            this.stopIdlePoller(workspace);
        };
    }

    hashHeld(workspace: string, path: TreePath, onHash: (hash: string | null) => void, hash: string | null): void {
        const watch = this.hashWatches.get(workspace)?.get(datasetPathToString(path))?.get(onHash);
        if (watch === undefined) return;
        watch.told = hash;
        watch.since = this.pollsStarted.get(workspace) ?? 0;
        // The next poll asks in full, and soon: what it reads is told to the watcher where it differs.
        const poller = this.workspacePollers.get(workspace);
        if (poller === undefined) return;
        poller.last = null;
        this.pollSoon(workspace);
    }

    /** Stops a workspace's poller once it has no path to reconcile and no hash
     *  to follow — without this, a long-lived session polls forever. */
    private stopIdlePoller(workspace: string): void {
        const poller = this.workspacePollers.get(workspace);
        if (!poller || poller.paths.size > 0 || this.hashWatches.has(workspace)) return;
        poller.handle?.clear();
        this.workspacePollers.delete(workspace);
    }

    /** Runs a workspace's poll every `ms` from now, restarting its timer when
     *  that is another interval than it runs at; no timer runs while the
     *  page is hidden. */
    private pollEvery(workspace: string, ms: number): void {
        const poller = this.workspacePollers.get(workspace);
        if (!poller || poller.currentMs === ms) return;
        poller.handle?.clear();
        poller.currentMs = ms;
        poller.handle = this.hidden ? null : this.clock.setInterval(() => this.pollWorkspaceStatus(workspace), ms);
    }

    /** Brings a workspace's poll back to the interval its watchers asked for:
     *  what it shows changed, or the viewer acted. */
    private pollSoon(workspace: string): void {
        const poller = this.workspacePollers.get(workspace);
        if (poller) this.pollEvery(workspace, poller.intervalMs);
    }

    /** Backs a workspace's poll off once it saw nothing change: its interval
     *  doubles, to at most the poller's backoff, and never below the interval
     *  asked for. */
    private backOff(workspace: string): void {
        const poller = this.workspacePollers.get(workspace);
        if (poller) this.pollEvery(workspace, Math.max(poller.intervalMs, Math.min(poller.currentMs * 2, poller.backoffMs)));
    }

    refresh(workspace: string): Promise<void> {
        // One immediate hash-gated poll, reusing the standing workspace poller,
        // as write() does after a confirmed set. No-op when nothing watches the
        // workspace. A poll in flight may have read the status before what the
        // caller refreshes for, so joining it could leave the change unseen
        // until the next interval: the refresh polls once it has settled. And
        // what that poll read is told to no hash watch: a record's Save asks
        // for a refresh as its answer comes, and its page moves to the state
        // the answer names at once — told what a poll read before the commit,
        // another session's write that came before it, the page would step
        // back to it.
        if (this.destroyed) return Promise.resolve();
        const poller = this.workspacePollers.get(workspace);
        if (poller === undefined) return Promise.resolve();
        this.refreshesAsked.set(workspace, (this.refreshesAsked.get(workspace) ?? 0) + 1);
        // A refresh asks in full: what it refreshes for may be content a
        // fetch failed, which the tag still names.
        poller.last = null;
        this.pollSoon(workspace);
        const inFlight = this.inFlightPolls.get(workspace);
        if (inFlight === undefined) return this.pollWorkspaceStatus(workspace);
        const again = () => (this.destroyed || !this.workspacePollers.has(workspace) ? undefined : this.pollWorkspaceStatus(workspace));
        return inFlight.then(again, again);
    }

    pollMark(workspace: string): number {
        return this.pollsStarted.get(workspace) ?? 0;
    }

    confirmedSince(workspace: string, path: TreePath, mark: number): boolean {
        return this.readSince(this.confirmedAt, workspace, path, mark);
    }

    confirmed(workspace: string, path: TreePath, mark: number): Promise<void> | undefined {
        if (this.destroyed || this.workspacePollers.get(workspace)?.paths.has(datasetPathToString(path)) !== true) return undefined;
        const key = datasetCacheKey(workspace, path);
        if ((this.confirmedAt.get(key) ?? 0) > mark) return Promise.resolve();
        return new Promise<void>((settle) => {
            const waits = this.confirmWaits.get(key);
            if (waits === undefined) this.confirmWaits.set(key, [{ mark, settle }]);
            else waits.push({ mark, settle });
        });
    }

    /**
     * Records that a poll found the content held of a key to be its dataset's,
     * and tells whoever waited for one started since their mark.
     *
     * @param key - The dataset's key
     * @param poll - The poll, by its number among its workspace's
     */
    private confirm(key: string, poll: number): void {
        this.confirmedAt.set(key, poll);
        ReactiveDatasetCache.settleWaits(this.confirmWaits, key, poll);
    }

    hashReadSince(workspace: string, path: TreePath, mark: number): boolean {
        return this.readSince(this.hashReadAt, workspace, path, mark);
    }

    hashRead(workspace: string, path: TreePath, mark: number): Promise<void> | undefined {
        if (this.destroyed || this.hashWatches.get(workspace)?.has(datasetPathToString(path)) !== true) return undefined;
        const key = datasetCacheKey(workspace, path);
        if ((this.hashReadAt.get(key) ?? 0) > mark) return Promise.resolve();
        return new Promise<void>((settle) => {
            const waits = this.hashReadWaits.get(key);
            if (waits === undefined) this.hashReadWaits.set(key, [{ mark, settle }]);
            else waits.push({ mark, settle });
        });
    }

    /**
     * Records that a poll read a watched key's hash, every watcher of it holding that hash from then, and tells
     * whoever waited for one started since their mark.
     *
     * @param key - The dataset's key
     * @param poll - The poll, by its number among its workspace's
     */
    private readHash(key: string, poll: number): void {
        this.hashReadAt.set(key, poll);
        ReactiveDatasetCache.settleWaits(this.hashReadWaits, key, poll);
    }

    /** Whether the last poll that `reads` holds of a dataset started since a mark; where it didn't, the host's no is thrown while it stands. */
    private readSince(reads: ReadonlyMap<string, number>, workspace: string, path: TreePath, mark: number): boolean {
        if ((reads.get(datasetCacheKey(workspace, path)) ?? 0) > mark) return true;
        const no = this.refusals.get(workspace);
        if (no !== undefined) throw new Error(no);
        return false;
    }

    /** Keeps the host's no to a workspace's poll, or, given none, forgets it; the readers of each path polled are told of a change. */
    private heard(workspace: string, no: string | undefined, polled: Iterable<string>): void {
        if (no === this.refusals.get(workspace)) return;
        if (no === undefined) this.refusals.delete(workspace);
        else this.refusals.set(workspace, no);
        this.batch(() => { for (const pathStr of polled) this.notifyChange(pathStr ? `${workspace}.${pathStr}` : workspace); });
    }

    /** Tells those waiting on a key for a poll started since their mark, and keeps the rest. */
    private static settleWaits(all: Map<string, { readonly mark: number; readonly settle: () => void }[]>, key: string, poll: number): void {
        const waits = all.get(key);
        if (waits === undefined) return;
        const left = waits.filter((wait) => wait.mark >= poll);
        if (left.length === 0) all.delete(key);
        else all.set(key, left);
        for (const wait of waits) if (wait.mark < poll) wait.settle();
    }

    /**
     * Poll workspace status and reconcile the cache with the server.
     * Concurrent calls for the same workspace dedupe to a single fetch.
     */
    private pollWorkspaceStatus(workspace: string): Promise<void> {
        const existing = this.inFlightPolls.get(workspace);
        if (existing) return existing;
        const promise = this.doPollWorkspaceStatus(workspace).finally(() => {
            this.inFlightPolls.delete(workspace);
        });
        this.inFlightPolls.set(workspace, promise);
        return promise;
    }

    private async doPollWorkspaceStatus(workspace: string): Promise<void> {
        if (this.destroyed) return;
        const poller = this.workspacePollers.get(workspace);
        if (!poller || (poller.paths.size === 0 && !this.hashWatches.has(workspace))) return;

        // Capture each watched key's write epoch BEFORE the status fetch:
        // any write that lands after this point owns its key's state, and
        // this poll's (potentially pre-write) content must not apply.
        const epochsAtStart = new Map<string, number>();
        for (const pathStr of poller.paths.keys()) {
            const key = pathStr ? `${workspace}.${pathStr}` : workspace;
            epochsAtStart.set(key, this.writeEpochs.get(key) ?? 0);
        }

        // Ask for what the poll watches and nothing else of the workspace: the
        // paths whose content it reconciles, and those whose hash it follows.
        // A UI binding a few datasets costs the server those, not the
        // workspace's status. And ask conditionally, with the tag of the last
        // full answer, while it covered the same paths and is younger than
        // STATUS_UNCHANGED_MAX_MS: a server that still holds that status
        // answers nothing, reading only the workspace's revision.
        const watched = new Set([...poller.paths.keys(), ...(this.hashWatches.get(workspace)?.keys() ?? [])]);
        const covering = [...watched].sort().join("\n");
        const now = this.now();
        // The refreshes asked for as the poll starts: one asked for while it is in flight overtakes it.
        const refreshes = this.refreshesAsked.get(workspace) ?? 0;
        // Which of the workspace's polls this is: what it finds current, it confirms as of its own start.
        const poll = (this.pollsStarted.get(workspace) ?? 0) + 1;
        this.pollsStarted.set(workspace, poll);
        const held = poller.last;
        const etag = held !== null && held.paths === covering && now - held.at < STATUS_UNCHANGED_MAX_MS ? held.etag : undefined;
        let status;
        try {
            status = await this.api.workspaceStatus(workspace, [...watched].map((pathStr) => this.stringToPath(pathStr)), etag);
        } catch (error) {
            console.error(`Failed to poll workspace status for ${workspace}:`, error);
            this.backOff(workspace);
            const end = notSent(error instanceof Error ? error : new Error(String(error)));
            if (end.type === "invalid") this.heard(workspace, end.value.message, watched);
            return;
        }
        if (this.destroyed) return;
        this.heard(workspace, undefined, watched);
        if (status === null) {
            // The status the last full answer gave is current: nothing it
            // shows changed, and what the cache holds of each path it
            // reconciles is that path's still — but one a write owns.
            for (const pathStr of poller.paths.keys()) {
                const key = pathStr ? `${workspace}.${pathStr}` : workspace;
                if (!watched.has(pathStr) || (this.writeEpochs.get(key) ?? 0) !== epochsAtStart.get(key) || (this.pendingWriteCounts.get(key) ?? 0) > 0) continue;
                if (this.has(workspace, this.stringToPath(pathStr))) this.confirm(key, poll);
            }
            // And each hash a watch follows is the one its watchers were told — but one a watcher is still to be told, or
            // holds by evidence of its own since that answer, which no poll has yet compared with the dataset's.
            for (const [pathStr, callbacks] of this.hashWatches.get(workspace) ?? []) {
                if (!watched.has(pathStr) || held === null) continue;
                if ([...callbacks.values()].some((watch) => watch.told === undefined || watch.since >= held.poll)) continue;
                this.readHash(pathStr ? `${workspace}.${pathStr}` : workspace, poll);
            }
            this.backOff(workspace);
            return;
        }
        poller.last = typeof status.etag === "string" ? { etag: status.etag, paths: covering, at: now, poll } : null;

        const statusListeners = this.statusChangeListeners.get(workspace);
        if (statusListeners !== undefined && statusListeners.size > 0) {
            for (const listener of [...statusListeners]) {
                try {
                    listener();
                } catch (error) {
                    console.error(`A workspace status listener for ${workspace} failed:`, error);
                }
            }
        }

        // Whether the poll saw what it shows change: a hash a watch is told,
        // a status, or content to fetch or clear. One that saw none backs the
        // poll off; one that saw one brings it back to its interval.
        let changed = false;

        // Index once — the path loop below must not rescan the dataset
        // list per watched path.
        const infoByPath = new Map<string, DatasetStatusInfo>();
        for (const info of status.datasets) infoByPath.set(info.path, info);

        // Hash watches hear the hashes first: they fetch nothing, and a
        // watcher that throws must not cost the content paths their update.
        // A path watched since the request was made was not asked for, so the
        // answer says nothing of it: the next poll does. Nor does a poll a
        // refresh overtook say anything to them: the poll that refresh chains
        // reads after what it was asked for, and tells them then.
        const overtaken = (this.refreshesAsked.get(workspace) ?? 0) !== refreshes;
        // What an overtaken poll read it told no watch: its tag is not kept, so the poll its refresh chains asks in full.
        if (overtaken && this.hashWatches.has(workspace)) poller.last = null;
        for (const [pathStr, callbacks] of overtaken ? [] : this.hashWatches.get(workspace) ?? []) {
            if (!watched.has(pathStr)) continue;
            const info = infoByPath.get(pathStr ? `.${pathStr}` : "");
            const hash = info?.hash?.type === "some" ? info.hash.value : null;
            for (const [onHash, watch] of [...callbacks]) {
                if (!callbacks.has(onHash)) continue;
                // A watcher that came to hold a hash by evidence of its own once this poll had started
                // ({@link hashHeld}): the poll may have read before that evidence, and says nothing to it. Its tag is
                // not kept, so the next poll asks in full, and tells the watcher where the dataset's hash differs.
                if (watch.since >= poll) { poller.last = null; continue; }
                if (watch.told === hash) continue;
                changed = true;
                watch.told = hash;
                try {
                    onHash(hash);
                } catch (error) {
                    console.error(`A hash watch on ${workspace}.${pathStr} failed:`, error);
                }
            }
            // Every watcher of the path holds the hash this poll read, from here.
            if ([...callbacks.values()].every((watch) => watch.told === hash)) this.readHash(pathStr ? `${workspace}.${pathStr}` : workspace, poll);
        }

        // First pass — apply status updates synchronously, collect paths
        // that need a content fetch. Doing these in two passes lets us
        // batch the hash/status notifications under one `flush()` and
        // run the fetches in parallel.
        type PendingFetch =
            | { kind: "fetch"; key: string; path: TreePath; pathStr: string; newHash: string }
            | { kind: "clear"; key: string; path: TreePath };
        const pending: PendingFetch[] = [];

        this.batch(() => {
            for (const pathStr of poller.paths.keys()) {
                if (!watched.has(pathStr)) continue; // not asked for: the next poll
                const e3Path = pathStr ? `.${pathStr}` : "";
                const info = infoByPath.get(e3Path);
                const key = pathStr ? `${workspace}.${pathStr}` : workspace;
                const path = this.stringToPath(pathStr);
                const currentHash = info?.hash?.type === "some" ? info.hash.value : null;
                const knownHash = this.knownHashes.get(key);

                if (info?.status) {
                    const previous = this.statuses.get(key);
                    this.statuses.set(key, info.status);
                    if (!previous || previous.type !== info.status.type) {
                        changed = true;
                        this.notifyChange(key);
                    }
                }

                // Skip content reconciliation for keys with writes in
                // flight — the write pipeline owns them.
                if ((this.writeEpochs.get(key) ?? 0) !== epochsAtStart.get(key)
                    || (this.pendingWriteCounts.get(key) ?? 0) > 0) {
                    continue;
                }

                if (currentHash !== knownHash || !this.has(workspace, path)) {
                    if (currentHash !== null) {
                        pending.push({ kind: "fetch", key, pathStr, path, newHash: currentHash });
                    } else if (this.has(workspace, path)) {
                        pending.push({ kind: "clear", key, path });
                    }
                } else {
                    // Held under the hash this poll read: the dataset's content as of this poll.
                    this.confirm(key, poll);
                }
            }
        });

        if (changed || pending.length > 0) this.pollSoon(workspace);
        else this.backOff(workspace);

        if (pending.length === 0) return;

        // Run all fetches in parallel; per-path errors are isolated. The
        // results apply under the write-epoch guard: a key written while
        // the fetch was in flight keeps its optimistic bytes.
        const fetched = await Promise.allSettled(
            pending.map(p => p.kind === "fetch"
                ? this.api.get(workspace, p.path).then(result => ({ p, result }))
                : Promise.resolve({ p, result: null as { data: Uint8Array; hash: string | null } | null }),
            ),
        );
        if (this.destroyed) return;

        // A fetch that failed is tried again by the next poll, which asks in
        // full: the tag names the content as fetched, which it is not.
        let failed = false;
        this.batch(() => {
            for (let i = 0; i < pending.length; i++) {
                const p = pending[i]!;
                const result = fetched[i]!;
                if (result.status === "rejected") {
                    console.error(`Failed to fetch dataset ${p.key}:`, result.reason);
                    failed = true;
                    continue;
                }
                if ((this.writeEpochs.get(p.key) ?? 0) !== epochsAtStart.get(p.key)) {
                    continue; // superseded by a write mid-flight
                }
                const queryKey = this.contentKey(workspace, p.path);
                if (p.kind === "fetch") {
                    this.client.setQueryData(queryKey, result.value.result!.data);
                    this.knownHashes.set(p.key, result.value.result!.hash ?? p.newHash);
                    this.confirm(p.key, poll);
                    this.notifyChange(p.key);
                } else {
                    this.client.removeQueries({ queryKey, exact: true });
                    this.knownHashes.set(p.key, null);
                    this.confirm(p.key, poll);
                    this.notifyChange(p.key);
                }
            }
        });
        if (failed) poller.last = null;
    }

    /**
     * Convert a path string back to TreePath.
     */
    private stringToPath(pathStr: string): TreePath {
        if (!pathStr) return [];
        return pathStr.split(".").map(field => variant("field", field));
    }

    // =========================================================================
    // Subscription API (mirrors UIStore for compatibility)
    // =========================================================================

    /**
     * Subscribe to changes on a specific key or all changes.
     */
    subscribe(callback: () => void): () => void;
    subscribe(key: string, callback: () => void): () => void;
    subscribe(keyOrCallback: string | (() => void), maybeCallback?: () => void): () => void {
        if (typeof keyOrCallback === "function") {
            // Global subscription
            this.globalSubscribers.add(keyOrCallback);
            return () => { this.globalSubscribers.delete(keyOrCallback); };
        } else {
            // Key-specific subscription
            const key = keyOrCallback;
            const callback = maybeCallback!;
            let subs = this.keySubscribers.get(key);
            if (!subs) {
                subs = new Set();
                this.keySubscribers.set(key, subs);
            }
            subs.add(callback);
            return () => {
                subs.delete(callback);
                // Only drop the key's registration if it still points at
                // OUR set — a stale disposer called twice must not tear
                // down a newer subscriber set under the same key.
                if (subs.size === 0 && this.keySubscribers.get(key) === subs) {
                    this.keySubscribers.delete(key);
                }
            };
        }
    }

    /**
     * Get global version for useSyncExternalStore.
     */
    getSnapshot(): number {
        return this.version;
    }

    /**
     * Get version for a specific key.
     */
    getKeyVersion(key: string): number {
        return this.keyVersions.get(key) ?? 0;
    }

    /**
     * Set scheduler for deferred notifications.
     */
    setScheduler(scheduler: ((notify: () => void) => void) | undefined): void {
        this.scheduler = scheduler;
    }

    /**
     * Batch multiple operations.
     */
    batch<T>(fn: () => T): T {
        this.batchDepth++;
        try {
            return fn();
        } finally {
            this.batchDepth--;
            if (this.batchDepth === 0) {
                this.flush();
            }
        }
    }

    /**
     * Notify subscribers of a change.
     */
    private notifyChange(key: string): void {
        // Increment key version
        const currentVersion = this.keyVersions.get(key) ?? 0;
        this.keyVersions.set(key, currentVersion + 1);

        this.changedKeys.add(key);

        if (this.batchDepth === 0) {
            this.flush();
        }
    }

    /**
     * Flush pending notifications.
     */
    private flush(): void {
        if (this.changedKeys.size === 0) return;

        if (this.scheduler) {
            // Defer notifications to avoid "setState during render" errors
            if (!this.flushScheduled) {
                this.flushScheduled = true;
                this.scheduler(() => this.doFlush());
            }
        } else {
            // Synchronous flush (no scheduler provided)
            this.doFlush();
        }
    }

    private doFlush(): void {
        this.flushScheduled = false;
        if (this.changedKeys.size === 0) return;

        // Snapshot + clear BEFORE notifying. Without this, a subscriber
        // that mutates the cache during its callback would add new keys
        // to `changedKeys`, which we'd then `clear()` at the end —
        // silently dropping the new notifications. Snapshot-first lets
        // the recursive flush (or the next batch) handle them.
        const keys = [...this.changedKeys];
        const globals = [...this.globalSubscribers];
        this.changedKeys.clear();

        this.version++;

        for (const key of keys) {
            const subs = this.keySubscribers.get(key);
            if (subs) for (const cb of subs) cb();
        }
        for (const cb of globals) cb();
    }

    /**
     * Cleanup resources. After `destroy()` returns, in-flight fetches,
     * polls, and writes that are still mid-await won't write to the cache —
     * `this.destroyed` short-circuits their post-await branches, and the
     * query client's in-flight fetches are torn down with it.
     */
    destroy(): void {
        this.destroyed = true;
        this.unwatchVisibility();
        for (const poller of this.workspacePollers.values()) {
            poller.handle?.clear();
        }
        this.workspacePollers.clear();
        this.inFlightPolls.clear();
        this.refreshesAsked.clear();
        this.pollsStarted.clear();
        this.confirmedAt.clear();
        this.confirmWaits.clear();
        this.hashReadAt.clear();
        this.hashReadWaits.clear();
        this.refusals.clear();
        this.hashWatches.clear();
        this.keySubscribers.clear();
        this.globalSubscribers.clear();
        this.knownHashes.clear();
        this.statuses.clear();
        this.keyVersions.clear();
        this.changedKeys.clear();
        this.writeEpochs.clear();
        this.writeChains.clear();
        this.writeBaselines.clear();
        this.pendingWriteCounts.clear();
        this.statusChangeListeners.clear();
        this.client.clear();
        this.client.unmount();
    }

    onStatusChange(workspace: string, listener: () => void): () => void {
        let listeners = this.statusChangeListeners.get(workspace);
        if (listeners === undefined) {
            listeners = new Set();
            this.statusChangeListeners.set(workspace, listeners);
        }
        listeners.add(listener);
        return () => {
            const set = this.statusChangeListeners.get(workspace);
            if (set === undefined) return;
            set.delete(listener);
            if (set.size === 0) this.statusChangeListeners.delete(workspace);
        };
    }
}

/** True when `error` is query-core's cancellation rejection (a racing
 *  write aborted the fetch). */
function isCancelledError(error: unknown): boolean {
    return error instanceof CancelledError;
}

/** True when `error` is the server's `dataset_unassigned` response — a dataset
 *  with no value yet (a pending task output, or a UI-only input that no task
 *  computes). This is the `unset` status, NOT a failure: callers treat it as
 *  "no value" so a surface renders its own loading/empty state rather than
 *  crashing the whole tree. */
function isDatasetUnassignedError(error: unknown): boolean {
    return error instanceof ApiError && error.code === "dataset_unassigned";
}

/**
 * Create a new {@link ReactiveDatasetCache}. The caller is responsible
 * for constructing a {@link DatasetApi} adapter; in a React tree the
 * `<ReactiveDatasetProvider>` builds one from the surrounding
 * `<E3Provider>`. Tests inject a fake `clock` to drive polling
 * deterministically, and a `visibility` to hide and show the page.
 *
 * @param config - The cache's configuration: its workspace, and the
 *   intervals its polls run at
 * @param api - What every server round-trip goes through
 * @param clock - What the polls are timed by; the real clock unless given
 * @param visibility - Whether the page is hidden; the document's unless given
 * @returns The cache
 */
export function createReactiveDatasetCache(
    config: ReactiveDatasetCacheConfig,
    api: DatasetApi,
    clock?: Clock,
    visibility?: Visibility,
): ReactiveDatasetCache {
    return new ReactiveDatasetCache(config, api, clock, visibility);
}
