/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Runtime implementation for the `Record.bind` platform function — reading an
 * `e3.record`'s current state and applying its typed mutations from East UI.
 *
 * Hybrid of the two existing patterns: the READ side (`read`/`status`) is
 * served from the shared dataset cache (a record IS a dataset at
 * `.records.<name>`, preloaded + polled by the manifest like any dataset), so
 * there is no parallel fetcher; the WRITE side (`mutate.<name>`) goes through
 * the page's line for the record (`record-lines.ts`), one Save after another
 * in the order they were made, and the record's channel shows what the line
 * says of them. On a committed mutation the runtime
 * fires one `cache.refresh(ws)` so the record's bytes are re-fetched and
 * `read()` re-renders, and drops the history cache so the next `history()`
 * refetches. `commit.<name>` is the same write awaited, in the same line:
 * it resolves to the server's outcome, and a conflict fetches the record and
 * its history again before it settles. `draft.<name>` is the write not made:
 * the call as a draft (`FuncDraftType`), its arguments the bytes a commit
 * sends — it asks nothing of e3, the cache or the channel, and a bound
 * function's call carries it. The refresh is the workspace poll's,
 * which fetches the content of the paths the manifest preloads and no other:
 * a record also bound with `Data.bindPaged` (#1199) is not among them, so it
 * is never fetched whole — its windows hear its new revision through the
 * poll's hash watch instead. A read of it whole there has nothing to read,
 * and says so, naming the record and what to do (east-workspace#1779).
 *
 * A record read whole does not say which of its states the cache holds: its
 * bytes name no commit, and a record another write put back exactly as it was
 * reads as it did before a Save. The runtime knows when it read: it marks the
 * workspace's polls as each of a record's writes is answered, and says what
 * the cache holds of the record once a poll started since that answer has
 * found it the record's ({@link RecordRuntime.settledOf}) — which an editing
 * session reads a Save back at (east-ui-components' `settled-source.ts`). Of
 * a record read a page at a time, whose hash the cache follows, it says
 * whether a poll started since that answer has read the hash
 * ({@link RecordRuntime.followedOf}): from then the revision its pages are
 * pinned to is the record's as of a read made after the write.
 *
 * All handles bound to the same record in the same workspace share one mutation
 * channel (mutations serialize server-side under compare-and-swap). Mutation
 * signatures are validated against the deployed record's describe output.
 *
 * A composite record's handle declares its sources, and which of them loads
 * write. A redeploy may declare them anew under a page that stays open, whose
 * tasks are written again one at a time: for a while one binds the record as
 * it is declared now, and another as it was. So each declaration is held by
 * what bound it — the evaluations subscribed to it, tracked as they bind
 * ({@link RecordRuntime.buildHandle}) — and stands while one does; with none,
 * the one bound last. A source is locked that any declaration standing, or
 * the record as it is deployed, says loads write
 * ({@link RecordRuntime.externalSourcesOf}); and a declaration standing that
 * differs from the deployed record's is an older page's, which says so
 * ({@link RecordRuntime.sourceDriftOf}). Neither moves with which was bound
 * last, so two of them side by side settle: the record is described again
 * only as a declaration arrives that did not stand.
 *
 * A declaration says too how a row says which source it came from: the tag a
 * binding gives each source loads write (east-workspace#2079). The first one
 * standing that tags a source gives its tag
 * ({@link RecordRuntime.sourceTagOf}), so two bindings that tag it apart draw
 * one tag, the same however often either is evaluated. A tag is drawn and
 * nothing else: the deployed record knows none, and it is no part of a drift.
 *
 * @packageDocumentation
 */

import {
    ArrayType,
    ConflictError,
    East,
    EastTypeType,
    StructType,
    StringType,
    NullType,
    SortedMap,
    compareFor,
    equalFor,
    fromEastTypeValue,
    isValueOf,
    isVariant,
    parseFor,
    printFor,
    variant,
    some,
    none,
    encodeBeast2For,
    decodeBeast2For,
    isTypeValueStructurallyEqual,
    toEastTypeValue,
    type EastType,
    type EastTypeValue,
    type ValueTypeOf,
} from "@elaraai/east";
import { type PlatformFunction } from "@elaraai/east/internal";
import {
    RecordBindingSourceType,
    recordBindPlatformFn,
    recordBindTaggedPlatformFn,
    RecordBindPrimitives,
    RecordSourceTagsType,
    type FuncDraftType,
    type RecordBindingSource,
    type RecordSourceTag,
    type RecordSourceTags,
    type RecordErrorType,
    type RecordOutcomeType,
} from "@elaraai/e3-ui/internal";
import {
    notSent,
    recordLine,
    workspaceGet,
    workspaceRecordDescribe,
    workspaceRecordHistory,
    type LineWord,
    type RecordLine,
    type RecordSave,
    type SaveEnd,
    type RecordSignature,
    type MutationResult,
    type RecordHistoryResult,
    type RecordHistoryCommit,
    type RecordCommitInfo,
    type RequestOptions,
} from "@elaraai/e3-api-client";
import {
    registerReactiveTracker,
    registerPlatformImplementation,
    registerSettledSources,
    type SettledSource,
} from "@elaraai/east-ui-components/platform";
import { LATE_MS } from "@elaraai/east-ui-components/internal";
import { TrackedChannelStore } from "./tracked-channel.js";
import { trackDatasetPath } from "./bind-runtime.js";
import { endBefore, hasLine, pageLine } from "./record-lines.js";
import { recordMessages } from "./record-messages.js";
import { type ReactiveDatasetCacheInterface } from "./dataset-store.js";
import { runnerFailureOf } from "./runner-failure.js";
import type { TreePath } from "@elaraai/e3-types";

// =============================================================================
// API seam — the narrow surface the runtime talks through for the WRITE side.
// (The read side goes through the dataset cache, not this.) e3's record routes,
// over the fetch a host gives (e3-web's, in a test); the snapshot harness swaps
// in an in-memory implementation.
// =============================================================================

/**
 * Adapter for the workspace record endpoints. The default wraps
 * `@elaraai/e3-api-client`'s `workspaceRecordDescribe` /
 * `workspaceRecordLine` / `workspaceRecordHistory`. `read()` does NOT go
 * through here — it reads the record's dataset bytes from the shared cache.
 */
export interface RecordApi {
    /** Describe a record's mutations (name + extra arg types), for validation. */
    describe(workspace: string, record: string): Promise<RecordSignature>;
    /** The page's line for a record, which its Saves go through: the same one for every caller. `changed` is told its word. */
    line(workspace: string, record: string, changed: (word: LineWord) => void): RecordLine;
    /** Whether the page has a line for a record, or the page before it in this tab left Saves that have no outcome. */
    hasLine?(workspace: string, record: string): boolean;
    /** Read a record's commit chain (newest first). */
    history(workspace: string, record: string, limit: number | undefined, from?: string): Promise<RecordHistoryResult>;
    /** Read the workspace's deployed package hash, to detect redeployments and refresh cached record signatures. */
    deploymentVersion?(workspace: string): Promise<string | null>;
}

/**
 * Build the default {@link RecordApi} that talks to a real e3 server via
 * `@elaraai/e3-api-client`.
 *
 * @param apiUrl - Base URL of the e3 API server
 * @param repo - Repository name
 * @param getOptions - Reads the current request options — the token, and the
 *   `fetch` requests go through — so a rotated one is used at once
 * @returns The adapter
 */
export function createDefaultRecordApi(
    apiUrl: string,
    repo: string,
    getOptions: () => RequestOptions,
): RecordApi {
    return {
        async describe(workspace, record) {
            return workspaceRecordDescribe(apiUrl, repo, workspace, record, getOptions());
        },
        line: (workspace, record, changed) => pageLine(apiUrl, repo, workspace, record, getOptions, changed),
        hasLine: (workspace, record) => hasLine(apiUrl, repo, workspace, record),
        async history(workspace, record, limit, from) {
            return workspaceRecordHistory(apiUrl, repo, workspace, record, limit, getOptions(), from);
        },
        async deploymentVersion(workspace) {
            try {
                const ws = await workspaceGet(apiUrl, repo, workspace, getOptions());
                return ws.packageHash;
            } catch {
                return null;
            }
        },
    };
}

/** Reported when a deployed record's composite sources disagree with the UI's bound sources. */
export interface RecordSourceDrift {
    readonly record: string;
    readonly newlyExternal: readonly string[];
    readonly message: string;
}

const compareString = compareFor(StringType);
const stringEqual = equalFor(StringType);
const printString = printFor(StringType);
const printEastType = printFor(EastTypeType);
const sourcesArrayType = ArrayType(RecordBindingSourceType);
const sourceEqual = equalFor(RecordBindingSourceType);
const sourcesArrayEqual = equalFor(sourcesArrayType);
const printSources = printFor(sourcesArrayType);
const EMPTY_SOURCES: readonly RecordBindingSource[] = Object.freeze([]);
const tagsEqual = equalFor(RecordSourceTagsType);
const printTags = printFor(RecordSourceTagsType);
/** No source tagged: what a binding that gives none stands for. */
const NO_TAGS: RecordSourceTags = new SortedMap<string, RecordSourceTag>([], compareString);

/**
 * The bare name of the record an editing source names: `orders`, whatever form names it — the name itself, a path to
 * it (`.records.orders`, or `records.orders`, as a paged source's id has it), an index of it (`…@by_status`), or one of
 * its entries (`orders#…`).
 *
 * @param raw - The source's name for the record
 * @returns The record's name
 */
export function normalizeRecordName(raw: string): string {
    let name = raw.replace(/^\.?records\./, "");
    const at = name.indexOf("@");
    if (at >= 0) name = name.slice(0, at);
    const hash = name.indexOf("#");
    if (hash >= 0) name = name.slice(0, hash);
    return name;
}

/** Canonical sorted, deeply frozen copy of composite source descriptors. */
function freezeSources(sources: readonly RecordBindingSource[]): readonly RecordBindingSource[] {
    if (sources.length === 0) return EMPTY_SOURCES;
    return Object.freeze(
        [...sources]
            .map((s) => Object.freeze({ name: s.name, external: s.external }))
            .sort((a, b) => compareString(a.name, b.name)),
    );
}

/** Whether two lists of sources, in order, name the same ones. */
function namesEqual(a: readonly string[], b: readonly string[]): boolean {
    return a.length === b.length && a.every((name, i) => stringEqual(name, b[i]!));
}

/** Whether two drifts say the same. */
function driftEqual(a: RecordSourceDrift | null, b: RecordSourceDrift | null): boolean {
    return a === null || b === null ? a === null && b === null : stringEqual(a.message, b.message);
}

/** Compares a bound UI's declared sources against the deployed `RecordSignature.sources`. */
function computeSourceDrift(
    record: string,
    bound: readonly RecordBindingSource[],
    sig: RecordSignature,
): RecordSourceDrift | null {
    const deployedRaw = Array.isArray(sig.sources) ? sig.sources : [];
    const deployed = [...deployedRaw].sort((a, b) => compareString(a.name, b.name));
    const boundExt = new Set(bound.filter((s) => s.external).map((s) => s.name));
    const newlyExternal = deployed.filter((s) => s.external && !boundExt.has(s.name)).map((s) => s.name);
    const same = bound.length === deployed.length
        && bound.every((s, i) => sourceEqual(s, deployed[i]!));
    if (same) return null;
    const message = newlyExternal.length > 0
        ? `Record "${record}" now has external source(s) (${newlyExternal.join(", ")}) in the deployed package — reload to pick up the updated surface`
        : `Record "${record}" sources changed in the deployed package — reload to pick up the updated definition`;
    return { record, newlyExternal: Object.freeze(newlyExternal), message };
}

// =============================================================================
// Value-level helpers
// =============================================================================

type RecordError = ValueTypeOf<RecordErrorType>;
type RecordOutcome = ValueTypeOf<RecordOutcomeType>;
type FuncDraft = ValueTypeOf<FuncDraftType>;
type RecordMutateTag = "idle" | "running" | "committed" | "failed" | "cancelled";
type CommitInfo = RecordCommitInfo;

/**
 * A commit of the API's history as `record.history` carries it: its own
 * fields, without the preview of its arguments, which `RecordCommitInfoType`
 * does not hold.
 */
function commitInfo(commit: RecordHistoryCommit): CommitInfo {
    return {
        hash: commit.hash,
        parent: commit.parent,
        state: commit.state,
        mutation: commit.mutation,
        actor: commit.actor,
        at: commit.at,
        delta: commit.delta,
    };
}

/**
 * A mutation's arguments as a write sends them: each as beast2 bytes at its
 * declared type. One encoding for a commit and for a draft of it, so the two
 * hold the same bytes.
 *
 * @param argTypes - The mutation's declared argument types, in order
 * @returns The encoder, over the arguments in that order
 */
function mutationArgsEncoder(argTypes: readonly EastTypeValue[]): (args: readonly unknown[]) => Uint8Array[] {
    const encoders = argTypes.map(type => encodeBeast2For(type));
    return args => args.map((arg, i) => encoders[i]!(arg));
}

/** A handle's signature, recovered from the instantiated handle type. */
interface RecordHandleSignature {
    readonly stateType: EastTypeValue;
    readonly mutations: ReadonlyMap<string, EastTypeValue[]>;
}

/** Reserved (non-mutation) field names inside the handle's `mutate` struct. */
const RESERVED_MUTATE_FIELDS = new Set(["pending", "status", "error", "cancel"]);

/**
 * Introspect the instantiated handle struct type `H`: the state type comes
 * from the `read` field's FunctionType output, and the mutation names + arg
 * types come from the `mutate` sub-struct's non-reserved FunctionType fields.
 * The handle's shape IS the signature — there are no duplicate signature
 * arguments to drift out of sync.
 */
export function signatureOfRecordHandleType(handleType: EastTypeValue): RecordHandleSignature {
    if (handleType.type !== "Struct") {
        throw new Error(`Record.bind: handle type must be a Struct; got ${handleType.type}`);
    }
    const fields = handleType.value as { name: string; type: EastTypeValue }[];
    const read = fields.find(f => f.name === "read")?.type;
    const mutate = fields.find(f => f.name === "mutate")?.type;
    if (read?.type !== "Function") {
        throw new Error("Record.bind: handle type is missing its read closure");
    }
    if (mutate?.type !== "Struct") {
        throw new Error("Record.bind: handle type is missing its mutate struct");
    }
    const stateType = (read.value as { output: EastTypeValue }).output;
    const mutations = new Map<string, EastTypeValue[]>();
    for (const field of mutate.value as { name: string; type: EastTypeValue }[]) {
        if (RESERVED_MUTATE_FIELDS.has(field.name)) continue;
        if (field.type.type !== "Function") {
            throw new Error(`Record.bind: mutate field "${field.name}" must be a closure`);
        }
        mutations.set(field.name, (field.type.value as { inputs: EastTypeValue[] }).inputs);
    }
    return { stateType, mutations };
}

/** Map what became of a Save that is not in, or not known to be, onto a RecordError value. */
function errorOfEnd(outcome: Exclude<SaveEnd, { type: "committed" }>): RecordError {
    switch (outcome.type) {
        case "invalid":
            return { kind: variant("invalid", { message: outcome.value.message }), message: outcome.value.message, stderr: "" };
        case "not_saved":
            return { kind: outcome, message: recordMessages.notSaved({ why: outcome.value.type }), stderr: "" };
        case "unknown":
            return { kind: outcome, message: recordMessages.notKnown(), stderr: "" };
        case "failed":
            return {
                kind: variant("failed", { exitCode: outcome.value.exitCode }),
                // What failed it, in its runner's words or e3's of a runner it could not start; a runner killed says none
                message: runnerFailureOf(outcome.value.stderr)?.message ?? `reducer exited with code ${outcome.value.exitCode}`,
                stderr: outcome.value.stderr,
            };
        case "timed_out":
            return {
                kind: variant("timed_out", { ms: outcome.value.ms }),
                message: `mutation timed out after ${outcome.value.ms}ms (server deadline)`,
                stderr: outcome.value.stderr,
            };
        case "conflict":
            return {
                kind: variant("conflict", { attempts: outcome.value.attempts }),
                // A write the record no longer matches would disagree again: only
                // a lost race is worth trying again as it was.
                message: outcome.value.detail.type === "some"
                    ? `the write no longer matches the record (${outcome.value.detail.value}); re-read it and resubmit`
                    : `compare-and-swap conflicted after ${outcome.value.attempts} attempts; try again`,
                stderr: "",
            };
    }
}

/**
 * What a record's channel says of a Save that is not in. The channel is every handle's of the record, so whoever made
 * another Save with it reads this too: where some of those are in, nobody is told that theirs isn't.
 */
function errorOfWord({ end, someIn }: NonNullable<LineWord["notIn"]>): RecordError {
    if (!someIn) return errorOfEnd(end);
    if (end.type === "not_saved" || end.type === "unknown") return errorOfEnd(variant("unknown", null));
    const error = errorOfEnd(end);
    return { ...error, message: recordMessages.refusedBesideOthers({ why: error.message }) };
}

/**
 * What a read of a record whole says where its state is not loaded (east-workspace#1779): the record holds none yet,
 * or the surface pages it through `Data.bindPaged` and so never loads it whole (#1199), which leaves nothing there for
 * a read of it whole — a builder beside the library that pages its record. Which of the two the read cannot tell: a
 * paged record's windows follow its hash, and no store says the content was never asked for.
 *
 * @param name - The record's name
 * @returns The refusal's words
 */
function notLoaded(name: string): string {
    return `Record.bind: the \`${name}\` record is not loaded on this surface: it holds no state yet, or the surface pages it through ` +
        "Data.bindPaged, as <Query.Library> and <Studio.Library> do, and never loads it whole. What reads a record whole, as " +
        "<Query.Builder> and <Studio.Builder> do, needs a ui() of its own";
}

/** The dataset path a record's current value lives at. */
function recordPath(name: string): TreePath {
    return [variant("field", "records"), variant("field", name)];
}

/**
 * The record a dataset path is the current value of.
 *
 * @param path - A dataset's path
 * @returns The record's name; `undefined` for a path that is no record's
 */
export function recordOfPath(path: TreePath): string | undefined {
    const [root, name, ...rest] = path;
    return root !== undefined && name !== undefined && rest.length === 0 && root.type === "field" && root.value === "records" && name.type === "field"
        ? name.value : undefined;
}

/** Tracked mutation-channel key (one per record). */
export function recordChannelKey(workspace: string, name: string): string {
    return `record:${workspace}:${name}`;
}

/** The tracked key of one declaration of a record's sources: what each evaluation binding it subscribes to, and nothing notifies. */
function declarationKey(name: string, declaration: string): string {
    return `record-declared:${name}\u0000${declaration}`;
}

/** Dedicated tracked channel key for deployed source-drift / external-source changes (never notified on history/read polls). */
export function recordDriftChannelKey(workspace: string, name: string): string {
    return `record-drift:${workspace}:${name}`;
}

// =============================================================================
// Runtime
// =============================================================================

/** One tracked mutation channel per `(workspace, record)`. */
interface RecordEntry {
    /** What the record's line says ({@link RecordRuntime.said}): running while a Save has no outcome. */
    status: RecordMutateTag;
    /** Monotonic; a settling mutation whose seq is no longer current is
     *  discarded (latest-wins, and `cancel` orphans by bumping it). */
    launchSeq: number;
    /** What of the Saves is not in, until its person was told ({@link RecordLine.told}); or, while one runs, that it has no answer yet. */
    error?: RecordError;
    /** The settle promise of the in-flight mutation, if one is running. `start()`
     *  awaits it so a commit lands before the dataflow run reads the record. */
    inflight?: Promise<void>;
}

/** One declaration of a record's sources, as a binding makes it. */
interface RecordDeclaration {
    /** The sources, in canonical order. */
    readonly sources: readonly RecordBindingSource[];
    /** The tags it gives the sources loads write, by source. */
    readonly tags: RecordSourceTags;
}

/** The declarations of one record's sources the page has bound. */
interface RecordDeclarations {
    /** Each, by its canonical text, in the order they came. */
    readonly bound: Map<string, RecordDeclaration>;
    /** The one bound last. */
    last: string;
}

/** What a record's readers were last told of its sources. */
interface RecordSourcesTold {
    /** The sources loads write ({@link RecordRuntime.externalSourcesOf}), in order. */
    readonly external: readonly string[];
    readonly drift: RecordSourceDrift | null;
    /** Their tags ({@link RecordRuntime.sourceTagOf}). */
    readonly tags: RecordSourceTags;
}

/**
 * Encapsulates all `Record.bind` runtime state. The module-level
 * {@link defaultRecordRuntime} instance backs the registered platform; tests
 * construct their own for isolation.
 */
export class RecordRuntime extends TrackedChannelStore<RecordEntry> {
    private api: RecordApi | null = null;
    private cache: ReactiveDatasetCacheInterface | null = null;
    private workspace: string | null = null;

    // Describe signatures, fetched per (workspace, record), failures evicted, refreshed on redeploy.
    private readonly signatureCache = new Map<string, Promise<RecordSignature>>();
    // Latest resolved describe signatures, for reactive external-source and drift checks.
    private readonly deployedSignatures = new Map<string, RecordSignature>();
    // The composite source declarations the page has bound, by record.
    private readonly declarations = new Map<string, RecordDeclarations>();
    // The record each declaration's tracked key is of: whose sources are told again as one comes to stand, or stands no longer.
    private readonly declarationOf = new Map<string, string>();
    // What each record's readers were last told of its sources, by `${workspace}:${record}`.
    private readonly told = new Map<string, RecordSourcesTold>();
    // Last observed workspace deployment package hash, to detect redeployments.
    private deploymentVersion: string | null = null;
    private deploymentCheckInFlight = false;
    private deploymentCheckPending = false;
    private deploymentCheckEpoch = 0;
    private statusUnsub: (() => void) | null = null;
    // History per channel, fetched once + refreshed on commit.
    private readonly histories = new Map<string, CommitInfo[]>();
    private readonly historyInFlight = new Map<string, Promise<void>>();
    // Channels whose last history fetch failed. Guards `history()` from
    // re-issuing the request on every render (a failing endpoint would
    // otherwise spin); cleared on the next commit / on clear() so a later
    // mutation retries.
    private readonly historyFailed = new Set<string>();

    // Compiled-handle cache (issue #106 perf): keyed by (name, sourcesKey,
    // canonicalTypeHash(handleType)) with frozen binding & binding.sources.
    // Cleared on clear().
    private readonly handleCache = new Map<string, Record<string, unknown>>();

    // By channel, the workspace's polls as they stood when the record's last
    // committed write was answered (the cache's `pollMark`) — kept only for a
    // record the cache's polls read: its content, which they reconcile
    // (`whole`), or its hash, which a watch follows (`hash`). What the cache
    // holds of the record is the record's since that answer once a poll
    // started after the mark has found it so.
    private readonly answered = new Map<string, { readonly mark: number; readonly whole: boolean; readonly hash: boolean }>();

    protected createEntry(): RecordEntry {
        return { status: "idle", launchSeq: 0 };
    }

    // ----- wiring ----------------------------------------------------------

    /** Install the API adapter + dataset cache + workspace — called by the
     *  React provider (or a test, or the snapshot harness) before any handle
     *  is used. */
    initialize(api: RecordApi, cache: ReactiveDatasetCacheInterface, workspace: string): void {
        const changed = this.api !== api || this.cache !== cache || this.workspace !== workspace;
        const prevWorkspace = this.workspace;
        const workspaceChanged = prevWorkspace !== null && !stringEqual(prevWorkspace, workspace);
        const affectedChannels: string[] = [];
        if (changed) {
            this.statusUnsub?.();
            this.statusUnsub = null;
            this.deploymentCheckEpoch += 1;
            this.deploymentCheckInFlight = false;
            this.deploymentCheckPending = false;
            this.signatureCache.clear();
            if (prevWorkspace !== null) {
                for (const name of this.declarations.keys()) {
                    affectedChannels.push(recordChannelKey(prevWorkspace, name));
                    affectedChannels.push(recordDriftChannelKey(prevWorkspace, name));
                }
            }
            this.deployedSignatures.clear();
            this.told.clear();
            // Only drop the declarations when switching to a different workspace; token/API swaps on the same workspace keep them.
            if (workspaceChanged) {
                this.declarations.clear();
                this.declarationOf.clear();
            }
            this.deploymentVersion = null;
        }
        this.api = api;
        this.cache = cache;
        this.workspace = workspace;
        if (changed) {
            for (const ch of new Set(affectedChannels)) this.notify(ch);
            if (cache.onStatusChange !== undefined) {
                this.statusUnsub = cache.onStatusChange(workspace, () => {
                    void this.checkDeploymentChange();
                });
            }
            if (this.declarations.size > 0) {
                void this.checkDeploymentChange();
            }
        }
    }

    /**
     * Tear down the adapter and all record state.
     *
     * @param api - Clear only while this is the installed adapter, so a
     *   provider tearing down after another installed its own leaves that one
     *   in place
     */
    clear(api?: RecordApi): void {
        if (api !== undefined && this.api !== api) return;
        this.statusUnsub?.();
        this.statusUnsub = null;
        this.api = null;
        this.cache = null;
        this.workspace = null;
        this.deploymentVersion = null;
        this.deploymentCheckEpoch += 1;
        this.deploymentCheckInFlight = false;
        this.deploymentCheckPending = false;
        this.clearChannels();
        this.signatureCache.clear();
        this.deployedSignatures.clear();
        this.declarations.clear();
        this.declarationOf.clear();
        this.told.clear();
        this.histories.clear();
        this.historyInFlight.clear();
        this.historyFailed.clear();
        this.handleCache.clear();
        this.answered.clear();
    }

    private resolveWorkspace(): string {
        if (!this.workspace) {
            throw new Error("Record.bind: no workspace configured — mount a provider (or call initializeRecordApi) first");
        }
        return this.workspace;
    }

    /**
     * Observes a workspace deployment version (package hash). When the version
     * moves from a previously observed deployment, clears `signatureCache` and
     * eagerly refreshes every bound record's deployed signature so newly
     * external sources lock and reload banners surface before users draft edits.
     */
    observeDeployment(version: string | null): void {
        if (version === null) return;
        if (this.deploymentVersion === null) {
            this.deploymentVersion = version;
            return;
        }
        if (stringEqual(this.deploymentVersion, version)) return;
        this.deploymentVersion = version;
        void this.refreshSignatures();
    }

    /** Checks the workspace's deployed package hash via `api.deploymentVersion`, refreshing signatures on change. */
    async checkDeploymentChange(): Promise<void> {
        const api = this.api;
        const workspace = this.workspace;
        if (!api?.deploymentVersion || !workspace) return;
        if (this.deploymentCheckInFlight) {
            this.deploymentCheckPending = true;
            return;
        }
        const epoch = this.deploymentCheckEpoch;
        this.deploymentCheckInFlight = true;
        this.deploymentCheckPending = false;
        try {
            const next = await api.deploymentVersion(workspace);
            if (this.deploymentCheckEpoch === epoch && this.api === api && this.workspace === workspace) {
                this.observeDeployment(next);
            }
        } finally {
            if (this.deploymentCheckEpoch === epoch) {
                this.deploymentCheckInFlight = false;
                if (this.deploymentCheckPending) {
                    this.deploymentCheckPending = false;
                    void this.checkDeploymentChange();
                }
            }
        }
    }

    /** Clears cached signatures and eagerly re-fetches every bound record's deployed signature. */
    async refreshSignatures(): Promise<void> {
        const api = this.api;
        const workspace = this.workspace;
        if (!api || !workspace) return;
        this.signatureCache.clear();
        const records = [...this.declarations.keys()];
        await Promise.allSettled(records.map((record) => this.signature(workspace, record)));
    }

    /** Subscribes to redeploy source-drift / external-source updates for `record` in the active workspace. */
    subscribeRecord(record: string, cb: () => void): () => void {
        const workspace = this.workspace;
        if (workspace === null) return () => {};
        return this.subscribe(recordDriftChannelKey(workspace, normalizeRecordName(record)), cb);
    }

    /** Monotonic version counter for `record`'s drift channel in the active workspace (for `useSyncExternalStore`). */
    getRecordVersion(record: string): number {
        const workspace = this.workspace;
        if (workspace === null) return 0;
        return this.getKeyVersion(recordDriftChannelKey(workspace, normalizeRecordName(record)));
    }

    /** External source names known from the latest deployed signature for `record` (reactive). */
    deployedExternalSourcesOf(record: string): readonly string[] {
        const workspace = this.workspace;
        if (workspace === null) return [];
        const bare = normalizeRecordName(record);
        this.track(recordDriftChannelKey(workspace, bare));
        const sig = this.deployedSignatures.get(`${workspace}:${bare}`);
        if (sig === undefined || !Array.isArray(sig.sources)) return [];
        return sig.sources.filter((s) => s.external).map((s) => s.name);
    }

    /**
     * The declarations of a record's sources that stand on the page: those an evaluation subscribed now bound — a task
     * written before a redeploy and one written after it each its own — or, with none subscribed, the one bound last: a
     * page still in its first render, or a caller binding outside one.
     *
     * @param record - The record's name
     * @returns The declarations, in the order they came
     */
    private standing(record: string): readonly RecordDeclaration[] {
        const declared = this.declarations.get(record);
        if (declared === undefined) return [];
        const subscribed = [...declared.bound].filter(([text]) => this.isSubscribed(declarationKey(record, text))).map(([, declaration]) => declaration);
        return subscribed.length > 0 ? subscribed : [declared.bound.get(declared.last)!];
    }

    /** The drift of the first declaration standing that differs from the deployed record's; none before it is described. */
    private driftOf(workspace: string, record: string): RecordSourceDrift | null {
        const signature = this.deployedSignatures.get(`${workspace}:${record}`);
        if (signature === undefined) return null;
        for (const { sources } of this.standing(record)) {
            const drift = computeSourceDrift(record, sources, signature);
            if (drift !== null) return drift;
        }
        return null;
    }

    /** The sources loads write, by the declarations standing and the deployed record: each once, in order. */
    private loadedSources(workspace: string, record: string): readonly string[] {
        const signature = this.deployedSignatures.get(`${workspace}:${record}`);
        const said = [...this.standing(record).map(({ sources }) => sources), ...(signature !== undefined && Array.isArray(signature.sources) ? [signature.sources] : [])];
        return [...new Set(said.flatMap((sources) => sources.filter((s) => s.external).map((s) => s.name)))].sort(compareString);
    }

    /** The tag of each source a declaration standing tags: the first one's that does, in the order they came. */
    private givenTags(record: string): RecordSourceTags {
        const tags = new SortedMap<string, RecordSourceTag>([], compareString);
        for (const declaration of this.standing(record)) {
            for (const [source, tag] of declaration.tags) if (!tags.has(source)) tags.set(source, tag);
        }
        return tags;
    }

    /**
     * Tells a record's readers of its sources where they moved: which loads write, how each is tagged, or whether a
     * declaration standing differs from the deployed record's. Told as the deployed record is described, and as a declaration comes to stand
     * or stands no longer — never as one standing is bound again.
     */
    private tellSources(record: string): void {
        const workspace = this.workspace;
        if (workspace === null || !this.declarations.has(record)) return;
        const key = `${workspace}:${record}`;
        const prev = this.told.get(key);
        const next: RecordSourcesTold = {
            external: this.loadedSources(workspace, record), drift: this.driftOf(workspace, record), tags: this.givenTags(record),
        };
        this.told.set(key, next);
        if (prev !== undefined && namesEqual(prev.external, next.external) && driftEqual(prev.drift, next.drift) && tagsEqual(prev.tags, next.tags)) return;
        this.notifyAll([recordChannelKey(workspace, record), recordDriftChannelKey(workspace, record)]);
    }

    /**
     * Subscribes to a channel. An evaluation subscribed to a declaration it bound makes it stand, which its record's
     * readers are told of once its render is done.
     */
    override subscribe(key: string, callback: () => void): () => void {
        const stands = this.isSubscribed(key);
        const stop = super.subscribe(key, callback);
        if (!stands) this.declarationMoved(key);
        return stop;
    }

    /** A declaration whose last evaluation left stands no longer, unless one subscribes again as its render ends. */
    protected override unsubscribed(key: string): void {
        this.declarationMoved(key);
    }

    /** Tells the record a declaration's key is of, if it is one's, once what is subscribing has settled. */
    private declarationMoved(key: string): void {
        const record = this.declarationOf.get(key);
        if (record !== undefined) queueMicrotask(() => { this.tellSources(record); });
    }

    /**
     * The sources of a record that loads write, as the page knows them now: those a declaration standing says, and
     * those the record as it is deployed says (reactive). The page's own are known as soon as the record is bound,
     * before the deployed record has been described.
     *
     * @param record - The record, by any name of it ({@link normalizeRecordName})
     * @returns Their names, each once
     */
    externalSourcesOf(record: string): readonly string[] {
        const workspace = this.workspace;
        if (workspace === null) return [];
        const bare = normalizeRecordName(record);
        this.track(recordDriftChannelKey(workspace, bare));
        return this.loadedSources(workspace, bare);
    }

    /**
     * How a row of one of a record's sources says it came from there: the tag a binding on the page gives the source
     * (reactive), the first one standing that gives it one.
     *
     * @param record - The record, by any name of it ({@link normalizeRecordName})
     * @param source - The source
     * @returns The tag; `undefined` for a source no binding tags, which is known by its own name
     */
    sourceTagOf(record: string, source: string): RecordSourceTag | undefined {
        const workspace = this.workspace;
        if (workspace === null) return undefined;
        const bare = normalizeRecordName(record);
        this.track(recordDriftChannelKey(workspace, bare));
        return this.givenTags(bare).get(source);
    }

    /**
     * How a declaration of `record` standing on the page differs from its deployed signature (reactive): a task written
     * before a redeploy, beside others written after it or alone. `null` where every one is the deployed record's.
     */
    sourceDriftOf(record: string): RecordSourceDrift | null {
        const workspace = this.workspace;
        if (workspace === null) return null;
        const bare = normalizeRecordName(record);
        this.track(recordDriftChannelKey(workspace, bare));
        return this.driftOf(workspace, bare);
    }

    /**
     * Checks whether a key id belongs to an external source — consulting the
     * compiled external sources, those the page declares, and any newly-external
     * sources learned from a refreshed deployed signature. Returns the external
     * source name or `undefined`.
     */
    externalSourceForId(
        record: string,
        keyType: EastType | EastTypeValue,
        id: string,
        compiledExternal: readonly string[] = [],
    ): string | undefined {
        const live = this.externalSourcesOf(record);
        if (compiledExternal.length === 0 && live.length === 0) return undefined;
        if (keyType.type !== "Variant") return undefined;
        const parsed = parseFor(keyType as EastType)(id);
        if (!parsed.success || !isVariant(parsed.value)) return undefined;
        const tag = parsed.value.type;
        if (compiledExternal.some((s) => stringEqual(s, tag)) || live.some((s) => stringEqual(s, tag))) {
            return tag;
        }
        return undefined;
    }

    /** The deployed describe signature for a record (fetched per deployment, evicted on failure). */
    private signature(workspace: string, record: string): Promise<RecordSignature> {
        const sigKey = `${workspace}:${record}`;
        let promise = this.signatureCache.get(sigKey);
        if (!promise) {
            const api = this.api;
            if (!api) return Promise.reject(new Error("Record.bind: no RecordApi installed"));
            const pending = api.describe(workspace, record).then((sig) => {
                // Only the last describe asked says what is deployed: one asked before a redeploy may answer after it.
                if (this.api === api && this.workspace === workspace && this.signatureCache.get(sigKey) === pending) {
                    this.deployedSignatures.set(sigKey, sig);
                    this.tellSources(record);
                }
                return sig;
            }).catch((err) => {
                if (this.signatureCache.get(sigKey) === pending) {
                    this.signatureCache.delete(sigKey);
                }
                throw err;
            });
            promise = pending;
            this.signatureCache.set(sigKey, promise);
        }
        return promise;
    }

    /** Validate a mutation's declared arg types and composite sources against the deployed signature. */
    private async validate(workspace: string, record: string, mutation: string, argTypes: EastTypeValue[]): Promise<ReturnType<typeof notSent> | null> {
        const invalid = (message: string): ReturnType<typeof notSent> => variant("invalid", { message });
        let sig: RecordSignature;
        try {
            sig = await this.signature(workspace, record);
        } catch (err) {
            // Nothing was sent
            return notSent(err instanceof Error ? err : new Error(String(err)));
        }
        // A write names no declaration, so with several standing it goes on where one is the deployed record's: an older
        // task's write to a source loads write now is the record's to refuse.
        const drifts = this.standing(record).map(({ sources }) => computeSourceDrift(record, sources, sig));
        const drift = drifts.every((each) => each !== null) ? drifts[0] ?? null : null;
        if (drift !== null) return invalid(drift.message);
        const deployed = sig.mutations.find(m => m.name === mutation);
        if (!deployed) return invalid(`no mutation "${mutation}" on record "${record}" in the deployed package`);
        // The deployed signature is another build's: a recursive type's wrappers are numbered by the process that
        // exported the package on one side and by this one on the other, naming one type — compared by its structure.
        const argsMatch = deployed.argTypes.length === argTypes.length
            && deployed.argTypes.every((t, i) => isTypeValueStructurallyEqual(t as EastTypeValue, argTypes[i]!));
        return argsMatch ? null : invalid(`signature mismatch for mutation "${mutation}": bound (${argTypes.length} args) disagrees with the deployed package`);
    }

    /**
     * Fetch a record's history once per channel (deduped); notify on settle.
     *
     * @param again - Fetch once more after a fetch in flight, which may have
     *   read the chain before what the caller fetches it for
     * @returns The fetch, settled once the history or its failure is in
     */
    private fetchHistory(workspace: string, record: string, key: string, again = false): Promise<void> {
        const inFlight = this.historyInFlight.get(key);
        if (inFlight !== undefined) return again ? inFlight.then(() => this.fetchHistory(workspace, record, key)) : inFlight;
        const fetch = (async () => {
            const api = this.api;
            try {
                if (!api) throw new Error("no RecordApi installed");
                const result = await api.history(workspace, record, undefined);
                this.histories.set(key, result.commits.map(commitInfo));
                this.historyFailed.delete(key);
            } catch {
                // Mark failed so `history()` stops re-issuing on every render;
                // a later commit / clear() drops this and retries.
                this.historyFailed.add(key);
            } finally {
                this.historyInFlight.delete(key);
                this.notify(key);
            }
        })();
        this.historyInFlight.set(key, fetch);
        return fetch;
    }

    /**
     * What the cache holds of a record read whole, once it has read the record
     * since the record's last write from here was answered.
     *
     * @remarks
     * The answer to a write names a commit the record holds, and what the cache
     * holds of the record is from a read after it once a status poll started
     * since the answer has found that content the record's — fetched it, or
     * found it held under the hash the poll read. Until then the cache may
     * hold the record as it was before the write. A record another write put
     * back exactly as it was holds, after the write, the bytes it held before:
     * only when they were read tells the two apart.
     *
     * @param name - The record's name
     * @returns A tracked reader of the record's bytes — `undefined` from it
     *   until the cache has read the record since, and the host's no thrown
     *   while that keeps it from it; `undefined` for a record no write from
     *   here has been answered for, or whose content the cache's polls do not
     *   reconcile (one read a page at a time, or held offline)
     */
    settledOf(name: string): SettledSource | undefined {
        const cache = this.cache;
        const workspace = this.workspace;
        if (cache === null || workspace === null) return undefined;
        const key = recordChannelKey(workspace, name);
        if (this.answered.get(key)?.whole !== true) return undefined;
        const path = recordPath(name);
        return () => {
            this.track(key);
            trackDatasetPath(workspace, path);
            const answer = this.answered.get(key);
            return answer !== undefined && cache.confirmedSince(workspace, path, answer.mark) ? cache.read(workspace, path) : undefined;
        };
    }

    /**
     * Whether the workspace has read a record's state since the record's last
     * write from here was answered, for a record whose hash the cache follows:
     * one read a page at a time.
     *
     * @remarks
     * The pages of such a record are pinned to a revision, which follows the
     * hash the workspace's status polls read. The answer to a write names the
     * revision the write made, and a page that has moved to another one since
     * the write was drafted cannot tell whether that one is older or newer:
     * revisions name content, and have no order. A status poll started since
     * the answer reads the record after the write, so from the moment one has
     * read its hash — telling its watchers, or finding them holding it — the
     * revision the pages are pinned to is the record's as of a read made
     * after the write.
     *
     * @param name - The record's name
     * @returns A tracked reader: whether a poll started since the answer has
     *   read the record's hash, the host's no thrown while that keeps one from
     *   it; `undefined` for a record no write from here has been answered for,
     *   or whose hash no watch follows
     */
    followedOf(name: string): (() => boolean) | undefined {
        const cache = this.cache;
        const workspace = this.workspace;
        if (cache === null || workspace === null) return undefined;
        const key = recordChannelKey(workspace, name);
        if (this.answered.get(key)?.hash !== true) return undefined;
        const path = recordPath(name);
        return () => {
            this.track(key);
            trackDatasetPath(workspace, path);
            const answer = this.answered.get(key);
            return answer !== undefined && cache.hashReadSince(workspace, path, answer.mark);
        };
    }

    /**
     * Has the workspace read some records again, from now: a status poll
     * started from here on finds the content the cache holds of each the
     * record's, or reads its hash.
     *
     * @remarks
     * What a bound function's call asks once it is answered
     * (east-workspace#1622, rules 9 and 12): the call read each record at the
     * commit it stood at, and a page that held an older one takes the newer
     * saves in before it lands the answer — or, the call refused because a
     * record moved under its drafts, before it hands them over again. A poll
     * started after the answer reads the records no older than the call did,
     * whatever commits those were: a record read whole names none
     * ({@link RecordRuntime.settledOf}). One poll is started for them all, the
     * workspace's own, after one mark: a poll reads every record, where a mark
     * and a poll a record would queue a whole poll behind the last for each
     * record after the first.
     *
     * @param names - The records' names
     * @returns Settles once a poll started from here on has read every one of
     *   them; at once for records the cache's polls do not read, or with no cache
     */
    readAgain(names: readonly string[]): Promise<void> {
        const cache = this.cache;
        const workspace = this.workspace;
        if (cache === null || workspace === null) return Promise.resolve();
        const mark = cache.pollMark(workspace);
        const waits = names.flatMap((name) => {
            const path = recordPath(name);
            return [cache.confirmed(workspace, path, mark), cache.hashRead(workspace, path, mark)].filter((wait) => wait !== undefined);
        });
        if (waits.length === 0) return Promise.resolve();
        void cache.refresh(workspace);
        return Promise.all(waits).then(() => undefined);
    }

    // ----- closure semantics -------------------------------------------------

    /** A record's line, its word shown on the record's channel. The adapter is there wherever the workspace is. */
    private line(workspace: string, record: string): RecordLine {
        return this.api!.line(workspace, record, (word) => { this.said(workspace, record, word); });
    }

    /**
     * What a record's line says now, on the record's channel: a Save without an outcome runs, and says so once it has had
     * none for long; and with none left, the first that is not in stands there ({@link errorOfWord}) until a button is
     * pressed, or, where it is a table's own, until that table saves again.
     */
    private said(workspace: string, record: string, word: LineWord): void {
        const key = recordChannelKey(workspace, record), entry = this.entry(key);
        // The viewer stopped waiting, or nothing ran since: what stands stands. But what the page before this one left
        // unsent is said, though nothing ran in this one
        const left = entry.status === "idle" && word.notIn !== null;
        if (entry.status === "cancelled" || (!word.pending && entry.status !== "running" && !left)) return;
        const was = entry.status, had = entry.error;
        const error = word.pending ? (word.noAnswer ? had ?? { kind: variant("unknown", null), message: recordMessages.noAnswer(), stderr: "" } : undefined)
            : word.notIn === null ? undefined : errorOfWord(word.notIn);
        entry.status = word.pending ? "running" : error === undefined ? "committed" : "failed";
        if (error === undefined) delete entry.error; else entry.error = error;
        if (entry.status !== was || !Object.is(error, had)) this.notify(key);
    }

    /**
     * Run one mutation on the record's channel, and settle to the server's
     * outcome.
     *
     * @remarks
     * It goes through the record's line: after every Save that was made before
     * it, and once. The channel shows what the line says of all of them
     * ({@link RecordRuntime.said}); the outcome returned is this Save's own. A
     * commit refreshes the record's bytes and drops its history. A conflict
     * fetches both again before the outcome settles, so an awaiting caller
     * reads the state and the history its write lost to.
     *
     * One of which the record has forgotten too much to say may be in: the
     * workspace is polled again as after a commit, and who sent it reads from
     * the record whether it is ({@link RecordRuntime.followedOf}).
     *
     * @param request - The write's request id, when it has one
     * @returns The outcome
     */
    private runMutation(
        workspace: string, record: string, mutation: string, argTypes: EastTypeValue[], args: unknown[], request?: string,
    ): Promise<RecordOutcome> {
        const key = recordChannelKey(workspace, record);
        const encoded = mutationArgsEncoder(argTypes)(args);
        // One that a page before this one made is handed in again by its session, and nobody pressed
        const before = request === undefined ? undefined : endBefore(request);
        // While one runs nothing was said yet of those before: what of them is not in stands, also once this one lands
        const told = before === undefined && this.entry(key).status !== "running";
        const { entry } = this.beginLaunch(key, e => { delete e.error; });
        const line = this.line(workspace, record);
        // An editing session's Save, which comes with its request's id, takes the place of its own before, and nobody need
        // have pressed it: what a button left is said until somebody presses one
        if (told) line.told(request === undefined ? undefined : mutation);

        const run = (async (): Promise<RecordOutcome> => {
            // It has its place in the line from here on, and goes once the deployed record is known to take it
            const outcome = await line.save(
                { mutation, args: encoded, check: this.validate(workspace, record, mutation, argTypes) },
                request === undefined ? undefined : { id: request, before },
            );
            if (outcome.type === "committed" || outcome.type === "unknown") {
                // What the cache holds of the record whole is the record's since
                // this answer once a poll started from here on finds it so: the
                // mark is taken before the refresh below starts one. A record
                // put back as it was is found so with no change of its bytes to
                // tell its readers of, so the channel tells them.
                const cache = this.cache;
                const mark = cache?.pollMark(workspace);
                const confirmed = mark === undefined ? undefined : cache?.confirmed(workspace, recordPath(record), mark);
                // And of a record read a page at a time: once one has read its hash, its watchers holding it.
                const followed = mark === undefined ? undefined : cache?.hashRead(workspace, recordPath(record), mark);
                if (mark === undefined || (confirmed === undefined && followed === undefined)) this.answered.delete(key);
                else {
                    const answer = { mark, whole: confirmed !== undefined, hash: followed !== undefined };
                    this.answered.set(key, answer);
                    const told = (): void => { if (this.answered.get(key) === answer) this.notify(key); };
                    void confirmed?.then(told);
                    void followed?.then(told);
                }
                // The record ref's commit hash moved — force one workspace poll so
                // the dataset cache refetches the record's bytes and read() re-renders.
                // Reuses the standing poller the manifest installed; no new poller.
                void cache?.refresh(workspace);
                // History grew — drop the cache (and any failed-fetch flag) so
                // the next history() refetches.
                this.histories.delete(key);
                this.historyFailed.delete(key);
                this.notify(key);
            } else if (outcome.type === "conflict") {
                // Another write moved the record: fetch it and its history
                // again before the outcome settles.
                this.histories.delete(key);
                this.historyFailed.delete(key);
                await Promise.all([this.cache?.refresh(workspace), this.fetchHistory(workspace, record, key, true)]);
            }
            return outcome;
        })();
        // start() drains the write, never its failure.
        const inflight = run.then(() => undefined, () => undefined);
        entry.inflight = inflight;
        void inflight.then(() => {
            const current = this.entries.get(key);
            if (current && current.inflight === inflight) delete current.inflight;
        });
        return run;
    }

    /**
     * The low-level primitives backing handle methods, bound to THIS runtime.
     * Registered globally (extension registry) and included by the scoped
     * platform (e3 `ui()` tasks) so a decoded handle re-binds here. The host
     * effects (dataset-cache reads + reactive tracking + mutation launch) live
     * here, keyed only on the plain-data record name; the state type rides as a
     * type-arg on `record_read`, and per-mutation arg types come from the
     * `record_mutate` ArgsStruct type-arg.
     */
    buildPrimitives(): PlatformFunction[] {
        // eslint-disable-next-line @typescript-eslint/no-this-alias
        const runtime = this;
        const requireCache = (): ReactiveDatasetCacheInterface => {
            if (!runtime.cache) {
                throw new Error("Record.bind: no dataset cache configured — mount a provider first");
            }
            return runtime.cache;
        };
        return [
            RecordBindPrimitives.read.implement((stateType: EastTypeValue) => {
                const decode = decodeBeast2For(stateType); // built once per type-resolution, not per read()
                return (nameArg: unknown) => {
                    const ws = runtime.resolveWorkspace();
                    const path = recordPath(nameArg as string);
                    trackDatasetPath(ws, path);
                    const bytes = requireCache().read(ws, path);
                    if (bytes === undefined) throw new Error(notLoaded(nameArg as string));
                    return decode(bytes);
                };
            }),
            RecordBindPrimitives.status.implement((nameArg: unknown) => {
                const ws = runtime.resolveWorkspace();
                const path = recordPath(nameArg as string);
                trackDatasetPath(ws, path);
                return requireCache().getStatus(ws, path);
            }),
            RecordBindPrimitives.history.implement((nameArg: unknown) => {
                const name = nameArg as string;
                const ws = runtime.resolveWorkspace();
                const key = recordChannelKey(ws, name);
                runtime.track(key);
                const cached = runtime.histories.get(key);
                if (cached === undefined) {
                    // Don't re-issue while a prior fetch is known to have failed
                    // (a commit / clear() clears the flag and retries).
                    if (!runtime.historyFailed.has(key)) void runtime.fetchHistory(ws, name, key);
                    return none;
                }
                return some(cached);
            }),
            RecordBindPrimitives.start.implement((nameArg: unknown) => {
                const ws = runtime.resolveWorkspace();
                const cache = requireCache();
                const inflight = runtime.entry(recordChannelKey(ws, nameArg as string)).inflight;
                // Drain any in-flight mutation first so the run reads the committed
                // state, then launch. Launch failures surface via dataflow status.
                void Promise.resolve(inflight)
                    .catch(() => undefined)
                    .then(() => cache.launchDataflow(ws))
                    .catch(() => undefined);
                return null;
            }),
            RecordBindPrimitives.mutatePending.implement((nameArg: unknown) => {
                const ws = runtime.resolveWorkspace();
                const key = recordChannelKey(ws, nameArg as string);
                runtime.track(key);
                return runtime.entry(key).status === "running";
            }),
            RecordBindPrimitives.mutateStatus.implement((nameArg: unknown) => {
                const ws = runtime.resolveWorkspace();
                const key = recordChannelKey(ws, nameArg as string);
                runtime.track(key);
                return variant(runtime.entry(key).status, null);
            }),
            RecordBindPrimitives.mutateError.implement((nameArg: unknown) => {
                const ws = runtime.resolveWorkspace();
                const key = recordChannelKey(ws, nameArg as string);
                runtime.track(key);
                const entry = runtime.entry(key);
                return entry.error !== undefined ? some(entry.error) : none;
            }),
            RecordBindPrimitives.mutateCancel.implement((nameArg: unknown) => {
                const ws = runtime.resolveWorkspace();
                // Drop the error + in-flight handle on cancel so a later start()
                // doesn't wait on the mutation the user just cancelled.
                runtime.cancelChannel(recordChannelKey(ws, nameArg as string), e => {
                    delete e.error;
                    delete e.inflight;
                });
                return null;
            }),
            RecordBindPrimitives.mutate.implement((argsStructType: EastTypeValue) =>
                (recordNameArg: unknown, mutationNameArg: unknown, argsStruct: unknown) => {
                    const fields = (argsStructType as { value: { name: string; type: EastTypeValue }[] }).value;
                    const obj = argsStruct as Record<string, unknown>;
                    const argTypes = fields.map(f => f.type);
                    const args = fields.map(f => obj[f.name]);
                    void runtime.runMutation(runtime.resolveWorkspace(), recordNameArg as string, mutationNameArg as string, argTypes, args);
                    return null;
                }),
            RecordBindPrimitives.commit.implement((argsStructType: EastTypeValue) =>
                async (recordNameArg: unknown, mutationNameArg: unknown, requestArg: unknown, argsStruct: unknown) => {
                    const fields = (argsStructType as { value: { name: string; type: EastTypeValue }[] }).value;
                    const obj = argsStruct as Record<string, unknown>;
                    const request = requestArg as string;
                    return runtime.runMutation(runtime.resolveWorkspace(), recordNameArg as string, mutationNameArg as string,
                        fields.map(f => f.type), fields.map(f => obj[f.name]), request === "" ? undefined : request);
                }),
            // The write not made: the call as a draft, its arguments as a commit sends them. It asks nothing of the
            // workspace, the cache or the channel — no read, no launch, no status moved.
            RecordBindPrimitives.draft.implement((argsStructType: EastTypeValue) => {
                const fields = (argsStructType as { value: { name: string; type: EastTypeValue }[] }).value;
                const encode = mutationArgsEncoder(fields.map(f => f.type)); // built once per type-resolution, not per draft
                return (recordNameArg: unknown, mutationNameArg: unknown, argsStruct: unknown): FuncDraft => {
                    const obj = argsStruct as Record<string, unknown>;
                    return { record: recordNameArg as string, mutation: mutationNameArg as string, args: encode(fields.map(f => obj[f.name])) };
                };
            }),
        ];
    }

    /**
     * Build the handle value for one `Record.bind` evaluation. Every method —
     * top-level AND nested `mutate.*` (incl. the dynamic per-mutation closures) —
     * is a thin IR-bearing `East.function` over {@link buildPrimitives}, capturing
     * only the record name (+ per-mutation name), so the handle is ordinary
     * serializable East data (issue #106).
     *
     * A declaration of the record's sources stands while an evaluation that
     * bound it is subscribed (east-workspace#2063): the page's output written
     * again after a redeploy binds the record as it is declared now, and the
     * old declaration goes with the evaluation it was of. As one arrives that
     * did not stand, the deployed record is described again, and the page's
     * declarations held to it.
     *
     * @param handleType - The instantiated handle's type
     * @param name - The record's name
     * @param rawSources - Its sources as the page declares them; none for a record of one source
     * @param tags - The tags it gives the sources loads write, by source
     * @returns The handle: the same object while the name, the sources and the type are the same
     */
    buildHandle(
        handleType: EastTypeValue,
        name: string,
        rawSources: readonly RecordBindingSource[] = EMPTY_SOURCES,
        tags: RecordSourceTags = NO_TAGS,
    ): Record<string, unknown> {
        const sources = freezeSources(rawSources);
        const sourcesText = printSources(sources as RecordBindingSource[]);
        const declaration = `${sourcesText}\u0000${printTags(tags)}`;
        const declared = this.declarations.get(name);
        const firstBind = declared === undefined;
        const stood = this.standing(name).some((each) => sourcesArrayEqual(each.sources as RecordBindingSource[], sources as RecordBindingSource[]));
        if (declared === undefined) this.declarations.set(name, { bound: new Map([[declaration, { sources, tags }]]), last: declaration });
        else {
            // One bound before keeps its place, so which of two gives a source its tag is not which was evaluated last.
            declared.bound.set(declaration, { sources, tags });
            declared.last = declaration;
        }
        // The evaluation binding it subscribes to it as its render ends: while it does, the declaration stands.
        const standsBy = declarationKey(name, declaration);
        this.declarationOf.set(standsBy, name);
        this.track(standsBy);
        if (firstBind && this.workspace !== null) {
            this.told.set(`${this.workspace}:${name}`, { external: this.loadedSources(this.workspace, name), drift: null, tags: this.givenTags(name) });
        }
        if (!firstBind && !stood && this.workspace !== null && this.api !== null) {
            // What the last describe said may be of the package before: asked again, its answer tells the record's readers
            // where the deployed sources, or whether the page's differ from them, moved.
            this.signatureCache.delete(`${this.workspace}:${name}`);
            void this.signature(this.workspace, name).catch(() => undefined);
        }
        if (firstBind && this.workspace !== null && this.api !== null) {
            // What the page before this one sent and has no outcome of is looked for at once, and shown as any Save is
            if (this.api.hasLine?.(this.workspace, name) === true) {
                const workspace = this.workspace, line = this.line(workspace, name);
                queueMicrotask(() => { if (line.word.pending) this.said(workspace, name, line.word); });
            }
            if (this.deploymentVersion === null) {
                void this.checkDeploymentChange();
            }
            // For composite records, eagerly validate deployed sources on first bind so a stale bundle opened
            // after a redeploy locks newly-external sources and shows a reload banner before users draft edits.
            if (sources.length > 0 && !this.deployedSignatures.has(`${this.workspace}:${name}`)) {
                void this.signature(this.workspace, name).catch(() => undefined);
            }
        }
        // Compiled-handle cache (issue #106 perf): keyed by canonical printed
        // (name, sources, handleType) so identical bindings return stable handle
        // identity across reactive frames without delimiter collisions. A tag is
        // no part of a handle: bindings that differ in one share it.
        const key = `${printString(name)}\u0000${sourcesText}\u0000${printEastType(handleType)}`;
        const cached = this.handleCache.get(key);
        if (cached) return cached;

        const fields = (handleType as { value: { name: string; type: EastTypeValue }[] }).value;
        const sig = signatureOfRecordHandleType(handleType);
        const stateTypeEast = fromEastTypeValue(sig.stateType);

        // Recover each method's exact return type from the handle type, so the
        // compiled wrappers match RecordBindHandleType without re-importing the types.
        const fnOut = (list: { name: string; type: EastTypeValue }[], n: string): EastType =>
            fromEastTypeValue(((list.find(f => f.name === n)!.type).value as { output: EastTypeValue }).output);
        const statusRet = fnOut(fields, "status");
        const historyRet = fnOut(fields, "history");
        const mfields = ((fields.find(f => f.name === "mutate")!.type).value as { name: string; type: EastTypeValue }[]);
        // The awaited writes — built only for a handle type that has them, so a
        // UI exported before them binds as it was.
        const cfields = fields.find(f => f.name === "commit")?.type.value as { name: string; type: EastTypeValue }[] | undefined;
        // The writes not made, as drafts: a handle has what its type names.
        const dfields = fields.find(f => f.name === "draft")?.type.value as { name: string; type: EastTypeValue }[] | undefined;

        const nameExpr = East.value(name, StringType);
        const platform = this.buildPrimitives();
        const P = RecordBindPrimitives;

        const mutate: Record<string, unknown> = {
            pending: East.compile(East.function([], fnOut(mfields, "pending"), ($) => { $.return(P.mutatePending(nameExpr)); }), platform),
            status: East.compile(East.function([], fnOut(mfields, "status"), ($) => { $.return(P.mutateStatus(nameExpr)); }), platform),
            error: East.compile(East.function([], fnOut(mfields, "error"), ($) => { $.return(P.mutateError(nameExpr)); }), platform),
            cancel: East.compile(East.function([], NullType, ($) => { $.return(P.mutateCancel(nameExpr)); }), platform),
        };
        const commit: Record<string, unknown> = {};
        const draft: Record<string, unknown> = {};
        for (const [mutationName, argTypes] of sig.mutations) {
            const argTypesEast = argTypes.map(t => fromEastTypeValue(t));
            // Bundle the mutation's N args into one struct (platform fns are fixed-arity).
            const ArgsStruct = StructType(argTypesEast.map((t, i): readonly [string, EastType] => [`arg${i}`, t]));
            const mutationNameExpr = East.value(mutationName, StringType);
            mutate[mutationName] = East.compile(East.function(argTypesEast, NullType, ($, ...args) => {
                const obj: Record<string, unknown> = {};
                args.forEach((a, i) => { obj[`arg${i}`] = a; });
                $.return(P.mutate([ArgsStruct], nameExpr, mutationNameExpr, East.value(obj as never, ArgsStruct)));
            }), platform);
            if (cfields !== undefined) {
                commit[mutationName] = East.compileAsync(East.asyncFunction([StringType, ...argTypesEast], fnOut(cfields, mutationName), ($, request, ...args) => {
                    const obj: Record<string, unknown> = {};
                    args.forEach((a, i) => { obj[`arg${i}`] = a; });
                    $.return(P.commit([ArgsStruct], nameExpr, mutationNameExpr, request as never, East.value(obj as never, ArgsStruct)));
                }), platform);
            }
            if (dfields !== undefined) {
                draft[mutationName] = East.compile(East.function(argTypesEast, fnOut(dfields, mutationName), ($, ...args) => {
                    const obj: Record<string, unknown> = {};
                    args.forEach((a, i) => { obj[`arg${i}`] = a; });
                    $.return(P.draft([ArgsStruct], nameExpr, mutationNameExpr, East.value(obj as never, ArgsStruct)));
                }), platform);
            }
        }

        const hasSourcesMarker = fields.some((f) => f.name === "sources");
        const sourcesMarker = hasSourcesMarker
            ? Object.freeze({
                external: Object.freeze(Object.fromEntries(sources.filter((s) => s.external).map((s) => [s.name, null]))),
                solution: Object.freeze(Object.fromEntries(sources.filter((s) => !s.external).map((s) => [s.name, null]))),
            })
            : undefined;
        const binding = Object.freeze({
            name,
            mutations: Object.freeze([...sig.mutations.keys()]),
            sources,
        });
        Object.freeze(mutate);
        Object.freeze(commit);
        Object.freeze(draft);
        const handle: Record<string, unknown> = Object.freeze({
            read: East.compile(East.function([], stateTypeEast, ($) => { $.return(P.read([stateTypeEast], nameExpr)); }), platform),
            status: East.compile(East.function([], statusRet, ($) => { $.return(P.status(nameExpr)); }), platform),
            history: East.compile(East.function([], historyRet, ($) => { $.return(P.history(nameExpr)); }), platform),
            mutate,
            ...(cfields !== undefined && { commit }),
            ...(dfields !== undefined && { draft }),
            start: East.compile(East.function([], NullType, ($) => { $.return(P.start(nameExpr)); }), platform),
            binding,
            ...(sourcesMarker !== undefined && { sources: sourcesMarker }),
        });
        this.handleCache.set(key, handle);
        return handle;
    }

    // ----- platform building -------------------------------------------------

    /** Build the `Record.bind` PlatformFunctions bound to this runtime: the
     *  one a binding calls, and the one a binding that tags its record's load
     *  sources calls. Pass `allowed=null` for unscoped impls; pass a Set of
     *  record names for manifest scoping. */
    buildPlatform(allowed: ReadonlySet<string> | null): PlatformFunction[] {
        const bind = (handleType: EastTypeValue, nameArg: unknown, sourcesArg: unknown, tags: RecordSourceTags) => {
            const name = nameArg as string;
            if (allowed && !allowed.has(name)) {
                throw new Error(
                    `Record.bind: record "${name}" is not in this UI task's manifest — ` +
                    `bind it in the task body so derivation records it`,
                );
            }
            if (!isValueOf(sourcesArg, sourcesArrayType)) {
                throw new Error(`Record.bind: record "${name}" has an invalid sources descriptor`);
            }
            return this.buildHandle(handleType, name, sourcesArg as readonly RecordBindingSource[], tags);
        };
        return [
            recordBindPlatformFn.implement((handleType: EastTypeValue) => (name: unknown, sources: unknown) => bind(handleType, name, sources, NO_TAGS)),
            recordBindTaggedPlatformFn.implement((handleType: EastTypeValue) => (name: unknown, sources: unknown, tags: unknown) => {
                if (!isValueOf(tags, RecordSourceTagsType)) {
                    throw new Error(`Record.bind: record "${name as string}" has invalid source tags`);
                }
                return bind(handleType, name, sources, tags as RecordSourceTags);
            }),
        ];
    }
}

// =============================================================================
// Default process-global runtime + free-function exports.
// =============================================================================

/** Process-global runtime backing the `RecordPlatform` export. */
export const defaultRecordRuntime = new RecordRuntime();

/** Install the record API adapter + dataset cache + workspace — called by the
 *  React provider on mount (or by a test, or the snapshot harness). */
export function initializeRecordApi(api: RecordApi, cache: ReactiveDatasetCacheInterface, workspace: string): void {
    defaultRecordRuntime.initialize(api, cache, workspace);
}

/**
 * Tear down the record API adapter and all record state.
 *
 * @param api - Clear only while this is the installed adapter
 */
export function clearRecordApi(api?: RecordApi): void {
    defaultRecordRuntime.clear(api);
}

/** Global, manifest-unscoped `Record.bind` impl + its backing primitives.
 *  Registered on module load (powers the extension registry decode path). */
export const RecordPlatform: PlatformFunction[] = [
    ...defaultRecordRuntime.buildPlatform(null),
    ...defaultRecordRuntime.buildPrimitives(),
];

/** Build a manifest-scoped `Record.bind` implementation + its backing primitives.
 *
 *  The `record_*` primitives MUST ship with the scoped platform: e3 `ui()` tasks
 *  render through `createScoped*()` arrays (UITaskPreview), NOT the global
 *  registry, so a serialized handle's methods would otherwise decode to
 *  "Platform function 'record_read' is not available". */
export function createScopedRecordPlatform(records: readonly string[]): PlatformFunction[] {
    return [
        ...defaultRecordRuntime.buildPlatform(new Set(records)),
        ...defaultRecordRuntime.buildPrimitives(),
    ];
}

// =============================================================================
// In-memory RecordApi — for a host with no server (the snapshot harness), never
// a test, whose records are e3's own (#1380): deterministic implementations;
// `mutate` writes the new state straight into the dataset cache (so `read()`
// re-renders offline without a poller) and appends a synthetic commit.
// =============================================================================

/** One offline record implementation for {@link createInMemoryRecordApi}. */
export interface InMemoryRecordDef {
    /** Record name (what `Record.bind` is bound to). */
    name: string;
    /** The record's state type. */
    stateType: EastType | EastTypeValue;
    /** Initial state value (seeds the dataset cache); absent for a record
     *  declared with no initial value, which holds no state — and refuses
     *  every mutation — until its first state is committed, as a deployed one
     *  does. */
    initial?: unknown;
    /** Mutations — each a reducer over the decoded state + decoded args. */
    mutations: {
        name: string;
        argTypes: (EastType | EastTypeValue)[];
        reduce: (state: unknown, ...args: unknown[]) => unknown;
    }[];
}

/**
 * Build an offline {@link RecordApi} from local implementations — the
 * snapshot harness's stand-in for a deployed record. Seeds each
 * record's current value into the dataset cache so `read()` works offline.
 *
 * @remarks
 * A reducer that throws a patch's `ConflictError` — `applyFor` over a patch
 * whose befores the state no longer holds — is the stale write the server
 * reports as a `conflict` naming the key; any other throw is a failed program.
 * Its Saves go through a page's line, as a deployed record's do: an id handed
 * in again is told what became of it, and runs nothing again.
 */
export function createInMemoryRecordApi(
    cache: ReactiveDatasetCacheInterface,
    workspace: string,
    defs: InMemoryRecordDef[],
): RecordApi {
    interface Compiled {
        stateType: EastTypeValue;
        mutations: Map<string, { argTypes: EastTypeValue[]; reduce: (state: unknown, ...args: unknown[]) => unknown }>;
        commits: CommitInfo[];
        seq: number;
        /** The record's line, and who hears its word. */
        line?: RecordLine;
        changed?: (word: LineWord) => void;
    }
    const compiled = new Map<string, Compiled>();
    /** Applies one Save, as the server does. */
    const apply = async (ws: string, record: string, c: Compiled, { mutation, args: sent }: RecordSave): Promise<MutationResult["outcome"]> => {
        const m = c.mutations.get(mutation);
        if (!m) return variant("invalid", { message: `no mutation "${mutation}"` });
        const current = cache.read(ws, recordPath(record));
        // A record that holds no state yet refuses the write, as the server does
        if (current === undefined) return variant("invalid", { message: `record '${record}' has no state yet: it is unassigned until its first state is committed` });
        const state = decodeBeast2For(c.stateType)(current);
        const args = sent.map((bytes, i) => decodeBeast2For(m.argTypes[i]!)(bytes));
        let next: unknown;
        try {
            next = m.reduce(state, ...args);
        } catch (err) {
            if (err instanceof ConflictError) return variant("conflict", { attempts: 1n, detail: some(`primary: ${err.message}`) });
            return variant("failed", { exitCode: 1n, stderr: err instanceof Error ? err.message : String(err) });
        }
        await cache.write(ws, recordPath(record), encodeBeast2For(c.stateType)(next));
        c.seq += 1;
        const commitHash = `${record}-${c.seq}`.padEnd(64, "0"), stateHash = `${record}-state-${c.seq}`.padEnd(64, "0");
        c.commits.unshift({ hash: commitHash, parent: some(c.commits[0]!.hash), state: stateHash, mutation, actor: "memory", at: new Date(0), delta: none });
        return variant("committed", { commitHash, stateHash });
    };
    for (const def of defs) {
        const stateType = toEastTypeValue(def.stateType as EastType);
        const mutations = new Map<string, { argTypes: EastTypeValue[]; reduce: (state: unknown, ...args: unknown[]) => unknown }>();
        for (const m of def.mutations) {
            mutations.set(m.name, { argTypes: m.argTypes.map(t => toEastTypeValue(t as EastType)), reduce: m.reduce });
        }
        const genesis: CommitInfo = {
            hash: `${def.name}-0`.padEnd(64, "0"),
            parent: none,
            state: `${def.name}-state-0`.padEnd(64, "0"),
            mutation: "$init",
            actor: "memory",
            at: new Date(0),
            delta: none,
        };
        compiled.set(def.name, { stateType, mutations, commits: [genesis], seq: 0 });
        // Seed the record's current value into the dataset cache; a record
        // declared with no initial value holds none
        if (def.initial !== undefined) void cache.write(workspace, recordPath(def.name), encodeBeast2For(stateType)(def.initial));
    }

    return {
        async describe(_ws, record) {
            const c = compiled.get(record);
            if (!c) throw new Error(`no in-memory record "${record}"`);
            return {
                name: record,
                mutations: [...c.mutations].map(([name, m]) => ({ name, argTypes: m.argTypes })),
                sources: [],
            } as unknown as RecordSignature;
        },
        line(ws, record, changed) {
            const c = compiled.get(record);
            if (!c) throw new Error(`no in-memory record "${record}"`);
            c.changed = changed;
            // No answer of it is ever lost, so nothing is ever asked about
            return c.line ??= recordLine({
                send: async ({ saves }) => {
                    const ends = [];
                    for (const save of saves) ends.push(await apply(ws, record, c, save));
                    return { heard: { begun: "memory", count: BigInt(c.seq) }, requestBytes: BigInt(Number.MAX_SAFE_INTEGER), asks: [], saves: ends, error: none };
                },
                changed: (word) => { c.changed?.(word); }, late: LATE_MS,
            });
        },
        async history(_ws, record, limit) {
            const c = compiled.get(record);
            if (!c) throw new Error(`no in-memory record "${record}"`);
            const commits = limit !== undefined ? c.commits.slice(0, limit) : c.commits;
            // The offline commits keep no arguments, so none is previewed
            return { commits: commits.map((commit) => ({ ...commit, args: none })) };
        },
    };
}

// =============================================================================
// Module-load registrations — wire the default runtime into east-ui hooks.
// Tests with their own `RecordRuntime` don't use these.
// =============================================================================

registerReactiveTracker({
    id: "record-bind",
    enableTracking: () => defaultRecordRuntime.enableTracking(),
    disableTracking: () => defaultRecordRuntime.disableTracking(),
    getStore: () => ({
        subscribe: (key, cb) => defaultRecordRuntime.subscribe(key, cb),
        getKeyVersion: (key) => defaultRecordRuntime.getKeyVersion(key),
    }),
});

registerPlatformImplementation(RecordPlatform);

// What an editing session reads a Save of a record read whole back at: a source's id is its record's name there.
registerSettledSources((sourceId) => defaultRecordRuntime.settledOf(sourceId));
