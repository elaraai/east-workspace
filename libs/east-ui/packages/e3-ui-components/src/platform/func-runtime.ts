/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Runtime implementation for the `Func.bind` platform function — calling
 * named package functions (`e3.function`) from East UI code, RPC-style.
 *
 * A tracked call is an un-awaited `FunctionApi.call` promise tagged with
 * the monotonic `launchSeq` it was issued under; whichever response still
 * holds the current seq writes the terminal state (latest-wins). A call is
 * the server's for its lifetime, and outlives the request that starts it:
 * `cancel`, and a call that supersedes another on its channel, bump the seq
 * and abort the in-flight call's signal, which asks the server to stop it.
 * So does its page going: the provider's teardown ({@link FuncRuntime.clear})
 * and the page closing for good (`pagehide`, unless the page is kept for the
 * back button) stop every call in flight. e3's client names each call before
 * it sends it, so a call is asked to stop however soon its page goes.
 *
 * All handles bound to the same function name in the same workspace share
 * one registry entry, mirroring how `Data.bind` handles share the dataset
 * cache by path. Declared signatures are validated against the deployed
 * package's function list before any call is sent.
 *
 * A handle of a function that lists `drafts` takes them as its call's last
 * argument (east-workspace#1620): unsaved edits of the records the function
 * reads, sent with the call, which e3 lays over them and never saves. The
 * channel keeps, with a call's result, the records that call drafted and the
 * commit each stood at; a draft the record refuses ends the call as the Save
 * of it would have ended, and the error names the draft.
 *
 * State (registry, signature cache, tracking context) is encapsulated in
 * the {@link FuncRuntime} class. A process-global {@link defaultFuncRuntime}
 * powers the `FuncPlatform` export; tests construct their own runtime for
 * isolation.
 *
 * @packageDocumentation
 */

import {
    East,
    ArrayType,
    StructType,
    OptionType,
    BooleanType,
    IntegerType,
    NullType,
    StringType,
    fromEastTypeValue,
    type EastType,
    type EastTypeValue,
    type ValueTypeOf,
    encodeBeast2For,
    decodeBeast2For,
    equalFor,
    isTypeValueEqual,
    none,
    printFor,
    some,
    toEastTypeValue,
    variant,
} from "@elaraai/east";
import { type PlatformFunction } from "@elaraai/east/internal";
import {
    funcBindPlatformFn, FuncBindPrimitives, FuncDraftType, FuncDraftedType, FuncStatusType, FuncErrorType,
} from "@elaraai/e3-ui/internal";
import { functionDraftEnded, functionDraftLabel, functionDraftsOutlasted } from "@elaraai/e3-types";
import { runnerFailureOf } from "./runner-failure.js";
import {
    workspaceFunctionList,
    workspaceFunctionCall,
    type ExecuteResult,
    type FunctionSignature,
    type RequestOptions,
} from "@elaraai/e3-api-client";
import {
    registerReactiveTracker,
    registerPlatformImplementation,
} from "@elaraai/east-ui-components/platform";
import { TrackedChannelStore } from "./tracked-channel.js";

// =============================================================================
// API seam — the narrow surface the runtime talks through: e3's function
// routes, over the fetch a host gives (e3-web's, in a test); the snapshot
// harness swaps in an in-memory implementation.
// =============================================================================

/** A draft, decoded: a call of a record's mutation that is not committed. */
export type FuncDraft = ValueTypeOf<FuncDraftType>;

/** A record a call drafted, decoded: its name and the commit it stood at. */
export type FuncDrafted = ValueTypeOf<FuncDraftedType>;

/** Request shape for {@link FunctionApi.call} — beast2-encoded positional
 *  args, and the call's drafts. Runner/limit overrides are deliberately not
 *  exposed (the deployed function's runner is authoritative). */
export interface FunctionCallArgs {
    args: Uint8Array[];
    /** The call's drafts: unsaved edits of records the function lists, which
     *  the call lays over them and never saves. None, and the function reads
     *  the workspace as saved. */
    drafts: FuncDraft[];
}

/** Options for {@link FunctionApi.call}. */
export interface FunctionCallOptions {
    /** Stops the call: the call stops waiting, and asks the server to stop it */
    signal?: AbortSignal;
}

/**
 * Adapter for the workspace function endpoints. The default wraps
 * `@elaraai/e3-api-client`'s `workspaceFunctionList` /
 * `workspaceFunctionCall`.
 */
export interface FunctionApi {
    /** List the workspace's deployed functions with their signatures. */
    list(workspace: string): Promise<FunctionSignature[]>;
    /**
     * Call a function, returning its terminal ExecuteResult once it ends,
     * however long it runs. Aborting `options.signal` stops the call: its
     * promise rejects with the abort, and the server is asked to stop it.
     */
    call(workspace: string, fn: string, req: FunctionCallArgs, options?: FunctionCallOptions): Promise<ExecuteResult>;
}

/** Options for {@link createDefaultFunctionApi}. */
export interface DefaultFunctionApiOptions {
    /**
     * How long a call's start waits for it to end before it answers
     * `running`, in milliseconds: the server's window unless set. A call that
     * ends within it costs one request; one that runs on past it is polled.
     */
    readonly startWaitMs?: number;
}

/**
 * Build the default {@link FunctionApi} that talks to a real e3 server via
 * `@elaraai/e3-api-client`.
 *
 * @param apiUrl - Base URL of the e3 API server
 * @param repo - Repository name
 * @param getOptions - Reads the current request options — the token, and the
 *   `fetch` requests go through — so a rotated one is used at once
 * @param options - How long a call's start waits for it to end
 * @returns The adapter
 */
export function createDefaultFunctionApi(
    apiUrl: string,
    repo: string,
    getOptions: () => RequestOptions,
    options: DefaultFunctionApiOptions = {},
): FunctionApi {
    return {
        async list(workspace) {
            return workspaceFunctionList(apiUrl, repo, workspace, getOptions());
        },
        async call(workspace, fn, req, call) {
            return workspaceFunctionCall(apiUrl, repo, workspace, fn, {
                // East values the handle was called with, each a value argument
                args: req.args.map(arg => variant("value", arg)),
                runner: none,
                limits: none,
                // The unsaved edits the handle was called with: none, and the
                // function reads the workspace as saved
                drafts: req.drafts,
            }, getOptions(), {
                // The call is started, and polled to its end; an abort asks the
                // server to stop it
                ...(call?.signal !== undefined && { signal: call.signal }),
                ...(options.startWaitMs !== undefined && { startWaitMs: options.startWaitMs }),
            });
        },
    };
}

// =============================================================================
// Value-level helpers
// =============================================================================

type FuncError = ValueTypeOf<FuncErrorType>;
type FuncStatusTag = ValueTypeOf<FuncStatusType>["type"];

/** A handle's signature, recovered from the instantiated handle type. */
interface FuncHandleSignature {
    /** The function's argument types: what its call takes before any drafts. */
    readonly inputs: EastTypeValue[];
    readonly output: EastTypeValue;
    /** Whether the handle is of a function that lists `drafts`: its call takes
     *  them after the arguments, and it has `drafted`. */
    readonly drafts: boolean;
}

/** The function's own signature: what a call sends, and what it decodes. */
type FuncCallSignature = Pick<FuncHandleSignature, "inputs" | "output">;

/** A call's drafts, as a drafted handle's `call` takes them last. */
const DraftsType = ArrayType(FuncDraftType);
const DRAFTS_TYPE_VALUE = toEastTypeValue(DraftsType);

/** An Integer a message names, as East prints it. */
const printInteger = printFor(IntegerType);

/** Two records' names, compared as East compares Strings. */
const stringEqual = equalFor(StringType);

/** The fields of an instantiated handle struct type. */
function handleFields(handleType: EastTypeValue): { name: string; type: EastTypeValue }[] {
    if (handleType.type !== "Struct") {
        throw new Error(`Func.bind: handle type must be a Struct; got ${handleType.type}`);
    }
    return handleType.value as { name: string; type: EastTypeValue }[];
}

/** Whether a handle type is of a function that lists `drafts`: one that has `drafted`, whose `call` takes them last. */
function takesDrafts(handleType: EastTypeValue): boolean {
    return handleFields(handleType).some(f => f.name === "drafted");
}

/**
 * Introspect the instantiated handle struct type `H`: the input types come
 * from the `call` field's FunctionType, the output type from the `read`
 * field's `Option(Output)` return. The handle's shape IS the signature —
 * there are no duplicate signature arguments to drift out of sync.
 *
 * A handle has what its type names: one with `drafted` is of a function that
 * lists `drafts`, and its `call`'s last input is the drafts, not an argument
 * of the function.
 */
export function signatureOfFuncHandleType(handleType: EastTypeValue): FuncHandleSignature {
    const fields = handleFields(handleType);
    const call = fields.find(f => f.name === "call")?.type;
    const read = fields.find(f => f.name === "read")?.type;
    if (call?.type !== "Function" || read?.type !== "Function") {
        throw new Error("Func.bind: handle type is missing its call/read closures");
    }
    const taken = (call.value as { inputs: EastTypeValue[] }).inputs;
    const drafts = takesDrafts(handleType);
    if (drafts && (taken.length === 0 || !isTypeValueEqual(taken[taken.length - 1]!, DRAFTS_TYPE_VALUE))) {
        throw new Error("Func.bind: a handle with drafted() takes the drafts as its call's last argument, an Array of drafts");
    }
    const readOut = (read.value as { output: EastTypeValue }).output;
    if (readOut.type !== "Variant") {
        throw new Error("Func.bind: read() must return Option(Output)");
    }
    const some = (readOut.value as { name: string; type: EastTypeValue }[]).find(a => a.name === "some");
    if (!some) {
        throw new Error("Func.bind: read() must return Option(Output)");
    }
    return { inputs: drafts ? taken.slice(0, -1) : taken, output: some.type, drafts };
}

/**
 * Build a FuncError value from an ExecuteResult's non-success outcome.
 *
 * A draft that ended the call before the function ran is named by its place
 * among the call's: by the outcome itself where the record refused it
 * (`conflict`), by the result's `draftEnd` where its mutation failed or the
 * call's time ran out (`functionDraftEnded` reads it, never the stderr, which
 * a function's own output may begin the same way: #1680's review), and in the
 * diagnostic where the call may not pass it (`invalid`). Where its mutation
 * failed, the error carries the draft too: its place and what its record said
 * of it, the message the mutation's program raised after the first line of
 * the call's stderr, which names the draft. A call whose time ran out once its
 * drafts were all laid says so (`functionDraftsOutlasted`), not that its
 * function ran out of it.
 */
function errorOfExecuteResult(result: ExecuteResult): FuncError {
    const outcome = result.outcome;
    const ended = functionDraftEnded(result);
    const draft = ended === null ? null : functionDraftLabel(ended, Number(ended.place), Number(ended.of));
    switch (outcome.type) {
        case "conflict": {
            const refused = functionDraftLabel(outcome.value, Number(outcome.value.place), Number(outcome.value.of));
            return {
                kind: variant("conflict", outcome.value),
                message: `${refused} no longer matches the record (${outcome.value.message}); re-read it and call again`,
                stdout: result.stdout,
                stderr: result.stderr,
            };
        }
        case "failed":
            return {
                kind: variant("failed", {
                    exitCode: outcome.value.exitCode,
                    // The draft whose mutation failed, and what its record said of it: what follows the line naming it.
                    draft: ended === null ? none : some({ place: ended.place, refusal: draftWords(result.stderr) }),
                }),
                // What failed it, in its runner's words or e3's of a runner it could not start; a runner killed says none
                message: draft === null
                    ? runnerFailureOf(result.stderr)?.message ?? `runner exited with code ${printInteger(outcome.value.exitCode)}`
                    : `${draft} failed with exit code ${printInteger(outcome.value.exitCode)}; the function did not run`,
                stdout: result.stdout,
                stderr: result.stderr,
            };
        case "invalid": {
            const diagnostics = outcome.value.diagnostics.map(d => {
                const at = d.filename.type === "some"
                    ? ` (${d.filename.value}${d.line.type === "some" ? `:${d.line.value}` : ""})`
                    : "";
                return `${d.message}${at}`;
            });
            return {
                kind: variant("invalid", { diagnostics }),
                message: diagnostics[0] ?? "invalid call",
                stdout: result.stdout,
                stderr: result.stderr,
            };
        }
        case "too_large":
            return {
                kind: variant("too_large", { bytes: outcome.value.bytes, limit: outcome.value.limit }),
                message: `result too large (${printInteger(outcome.value.bytes)} bytes, limit ${printInteger(outcome.value.limit)})`,
                stdout: result.stdout,
                stderr: result.stderr,
            };
        case "timed_out": {
            const ms = printInteger(outcome.value.ms);
            return {
                kind: variant("timed_out", { ms: outcome.value.ms }),
                message: draft !== null
                    ? `${draft} had not been laid when the call timed out after ${ms}ms; the function did not run`
                    : functionDraftsOutlasted(result)
                        ? `the call's drafts were laid, and its timeout of ${ms}ms ended before the function ran; the function did not run`
                        : `call timed out after ${ms}ms`,
                stdout: result.stdout,
                stderr: result.stderr,
            };
        }
        default:
            return transportError(`unexpected outcome "${outcome.type}"`);
    }
}

/**
 * What a record said of a draft its mutation refused: the call's stderr after its first line, which names the draft
 * — the message the mutation's program raised, without the places it was raised at, as a runner frames its failure;
 * else what follows that line, trimmed.
 *
 * @param stderr - The call's stderr
 * @returns The words; empty where there are none
 */
function draftWords(stderr: string): string {
    const lineEnd = stderr.indexOf("\n");
    const rest = lineEnd === -1 ? "" : stderr.slice(lineEnd + 1);
    return (runnerFailureOf(rest)?.message ?? rest).trim();
}

/** The draft whose mutation ended a failed call, decoded: its place among the call's drafts, from 1, and what its record said of it. */
export type FuncFailedDraft = ValueTypeOf<typeof FuncErrorType.fields.kind.cases.failed.fields.draft.cases.some>;

/**
 * The draft whose mutation failed as a call laid it, ending the call before its function ran (east-workspace#1619,
 * rule 8), as the call's error carries it: its place among the call's drafts, and what its record said of it.
 *
 * @param error - A call's error, as {@link errorOfExecuteResult} makes it
 * @returns The draft; `undefined` for a call that ended another way, and for a failed one no draft's mutation ended
 */
export function failedDraft(error: FuncError): FuncFailedDraft | undefined {
    return error.kind.type === "failed" && error.kind.value.draft.type === "some" ? error.kind.value.draft.value : undefined;
}

/**
 * What a record said of a draft it refused as a call laid it (east-workspace#1619, rule 8): the message its mutation's
 * program raised, as the call's error carries it — the reason a Save of the same edit is refused for. What shows why
 * a call ended says them in place of the call's own summary, which names the draft and no reason.
 *
 * @param error - A failed call's error, as {@link errorOfExecuteResult} makes it
 * @returns The record's words; `undefined` for a call no draft's mutation failed, and for one that said nothing
 */
export function draftRefusal(error: FuncError): string | undefined {
    const said = failedDraft(error)?.refusal;
    return said === undefined || said.length === 0 ? undefined : said;
}

function transportError(message: string): FuncError {
    return {
        kind: variant("transport", { message }),
        message,
        stdout: "",
        stderr: "",
    };
}

// =============================================================================
// Runtime
// =============================================================================

/** One tracked channel per `(workspace, name)`. */
interface FuncEntry {
    status: FuncStatusTag;
    /** Monotonic; a settling call whose seq is no longer current is
     *  discarded (latest-wins, and `cancel` orphans by bumping it). */
    launchSeq: number;
    /** Decoded Output of the last `succeeded` call. */
    result?: unknown;
    /** The records that call drafted, each with the commit it stood at as the
     *  server laid its drafts: kept with `result`, which it answers for. */
    drafted?: FuncDrafted[];
    /** Detail of the last `failed` call. */
    error?: FuncError;
    /** Stops the call in flight, while one is: a call that supersedes it, and
     *  `cancel`, abort it, which asks the server to stop it. */
    inflight?: AbortController;
}

/** Tracked-channel key. */
export function funcChannelKey(workspace: string, name: string): string {
    return `func:${workspace}:${name}`;
}

/** What tells a runtime its page is going: a page's window, or a stand-in. */
export type FuncPage = Pick<EventTarget, "addEventListener" | "removeEventListener">;

/** Options for {@link FuncRuntime}. */
export interface FuncRuntimeOptions {
    /**
     * The page whose closing stops the calls in flight: its `pagehide`, unless
     * the page is kept for the back button (`persisted`). Default: the global
     * object where it has events, a browser's window; none elsewhere.
     */
    readonly page?: FuncPage | null;
}

/** The global object as a page, where it has events: a browser's window. */
function globalPage(): FuncPage | null {
    const page: Partial<FuncPage> = globalThis;
    return typeof page.addEventListener === "function" && typeof page.removeEventListener === "function" ? page as FuncPage : null;
}

/**
 * Encapsulates all `Func.bind` runtime state. The module-level
 * {@link defaultFuncRuntime} instance backs the registered platform; tests
 * construct their own for isolation.
 */
export class FuncRuntime extends TrackedChannelStore<FuncEntry> {
    private api: FunctionApi | null = null;
    private workspace: string | null = null;

    /** The page whose closing stops the calls in flight; none outside a browser. */
    private readonly page: FuncPage | null;
    /** Stops watching the page, while an adapter is installed. */
    private unwatchPage: (() => void) | null = null;

    /**
     * @param options - The page whose closing stops the calls in flight
     */
    constructor(options: FuncRuntimeOptions = {}) {
        super();
        this.page = options.page === undefined ? globalPage() : options.page;
    }

    // Signature lists are fetched once per workspace and cached.
    private signatureLists = new Map<string, Promise<FunctionSignature[]>>();

    // Compiled-method cache (issue #106 perf): buildHandle compiles an East.function
    // per method per bind, and binds re-run every reactive frame. The method IR is a
    // pure function of the function's name (which fixes its signature), the records
    // it lists and the handle's form, and the methods resolve workspace/api LIVE, so
    // cached methods still re-bind; each bind is handed them with a binding of its
    // own. Cleared on clear().
    private readonly handleCache = new Map<string, Record<string, unknown>>();

    protected createEntry(): FuncEntry {
        return { status: "idle", launchSeq: 0 };
    }

    // ----- wiring ----------------------------------------------------------

    /** Install the API adapter + workspace — called by the React provider
     *  (or a test, or the snapshot harness) before any handle is used. From
     *  now until {@link clear}, the page closing for good stops the calls in
     *  flight. */
    initialize(api: FunctionApi, workspace: string): void {
        this.api = api;
        this.workspace = workspace;
        this.watchPage();
    }

    /**
     * Tear down the adapter and all call state. A call in flight is its
     * page's, and its page is going: each is asked to stop on the server.
     *
     * @param api - Clear only while this is the installed adapter, so a
     *   provider tearing down after another installed its own leaves that one
     *   in place
     */
    clear(api?: FunctionApi): void {
        if (api !== undefined && this.api !== api) return;
        this.stopInFlight();
        this.unwatchPage?.();
        this.unwatchPage = null;
        this.api = null;
        this.workspace = null;
        this.clearChannels();
        this.signatureLists.clear();
        this.handleCache.clear();
    }

    /** Stops the calls in flight once the page closes for good: a page kept
     *  for the back button may come back, its calls with it. */
    private watchPage(): void {
        const page = this.page;
        if (page === null || this.unwatchPage !== null) return;
        const onHide = (event: Event): void => {
            if ((event as PageTransitionEvent).persisted === true) return;
            this.stopInFlight();
        };
        page.addEventListener("pagehide", onHide);
        this.unwatchPage = () => page.removeEventListener("pagehide", onHide);
    }

    /** Cancels a channel's call in flight: the server is asked to stop it. */
    private cancelCall(key: string): void {
        this.cancelChannel(key, entry => {
            entry.inflight?.abort();
            delete entry.inflight;
        });
    }

    /** Cancels every call in flight, each asked to stop on the server. */
    private stopInFlight(): void {
        for (const key of [...this.entries.keys()]) this.cancelCall(key);
    }

    /** The deployed signature list for a workspace (fetched once). */
    private signatures(workspace: string): Promise<FunctionSignature[]> {
        let promise = this.signatureLists.get(workspace);
        if (!promise) {
            const api = this.api;
            if (!api) return Promise.reject(new Error("Func.bind: no FunctionApi installed"));
            promise = api.list(workspace).catch(err => {
                // Don't cache failures — the next call retries the list.
                this.signatureLists.delete(workspace);
                throw err;
            });
            this.signatureLists.set(workspace, promise);
        }
        return promise;
    }

    /** Validate a declared signature against the deployed list. Returns a
     *  FuncError when the name is unknown or the signature disagrees. */
    private async validate(workspace: string, name: string, sig: FuncCallSignature): Promise<FuncError | null> {
        let list: FunctionSignature[];
        try {
            list = await this.signatures(workspace);
        } catch (err) {
            return transportError(`failed to list workspace functions: ${err instanceof Error ? err.message : String(err)}`);
        }
        const deployed = list.find(f => f.name === name);
        if (!deployed) {
            return {
                kind: variant("invalid", { diagnostics: [`no function "${name}" in the deployed package`] }),
                message: `no function "${name}" in the deployed package`,
                stdout: "",
                stderr: "",
            };
        }
        // East's type equality: a recursive type's wrapper ids are the server's
        // on one side and this process's on the other, and name the same type.
        // The handle takes the arguments alone; the inputs the function reads
        // from the workspace are the server's to pass.
        const argsMatch = deployed.argTypes.length === sig.inputs.length
            && deployed.argTypes.every((t, i) => isTypeValueEqual(t, sig.inputs[i]!));
        const outputMatches = isTypeValueEqual(deployed.outputType, sig.output);
        if (!argsMatch || !outputMatches) {
            const message = `signature mismatch for "${name}": bound (${sig.inputs.length} arguments) disagrees with the deployed package`;
            return {
                kind: variant("invalid", { diagnostics: [message] }),
                message,
                stdout: "",
                stderr: "",
            };
        }
        return null;
    }

    // ----- closure semantics -------------------------------------------------

    private launch(workspace: string, name: string, sig: FuncCallSignature, args: unknown[], drafts: FuncDraft[]): void {
        const key = funcChannelKey(workspace, name);
        // The call this one supersedes is stopped on the server (latest-wins)
        const controller = new AbortController();
        const { settle: settleLaunch } = this.beginLaunch(key, e => {
            e.inflight?.abort();
            e.inflight = controller;
        });
        // A call that settles is in flight no longer
        const settle = (mutate: (entry: FuncEntry) => void): void => settleLaunch(e => {
            mutate(e);
            if (e.inflight === controller) delete e.inflight;
        });

        void (async () => {
            const invalid = await this.validate(workspace, name, sig);
            if (invalid) {
                settle(e => { e.status = "failed"; e.error = invalid; });
                return;
            }
            const api = this.api;
            if (!api) {
                settle(e => { e.status = "failed"; e.error = transportError("no FunctionApi installed"); });
                return;
            }
            // Superseded, or cancelled, while it was validated: nothing is sent
            if (controller.signal.aborted) return;
            let result: ExecuteResult;
            try {
                const encoded = args.map((arg, i) => encodeBeast2For(sig.inputs[i]!)(arg));
                result = await api.call(workspace, name, { args: encoded, drafts }, { signal: controller.signal });
            } catch (err) {
                settle(e => {
                    e.status = "failed";
                    e.error = transportError(err instanceof Error ? err.message : String(err));
                });
                return;
            }
            // A host's FunctionApi that did not send the drafts ran the call over the workspace as saved: a
            // result that names no draft of a record the call drafted is not the answer over the drafts, and
            // is refused, never shown as that answer. A refused call, `invalid`, laid none and names none.
            const unsent = result.outcome.type === "invalid"
                ? undefined
                : drafts.find(draft => !result.drafts.some(drafted => stringEqual(drafted.record, draft.record)));
            if (unsent !== undefined) {
                const message = `the call passed ${drafts.length} draft(s), and its result names no draft of record '${unsent.record}': ` +
                    "the host's function API did not send them, and the function read the workspace as saved";
                settle(e => { e.status = "failed"; e.error = transportError(message); });
                return;
            }
            if (result.outcome.type === "success") {
                let decoded: unknown;
                try {
                    decoded = decodeBeast2For(sig.output)(result.outcome.value.value);
                } catch (err) {
                    settle(e => {
                        e.status = "failed";
                        e.error = transportError(`failed to decode result: ${err instanceof Error ? err.message : String(err)}`);
                    });
                    return;
                }
                // The result, and with it the records its call drafted
                const drafted = result.drafts;
                settle(e => { e.status = "succeeded"; e.result = decoded; e.drafted = drafted; delete e.error; });
            } else {
                const error = errorOfExecuteResult(result);
                settle(e => { e.status = "failed"; e.error = error; });
            }
        })();
    }

    /**
     * The low-level primitives backing handle methods, bound to THIS runtime.
     * Registered globally (extension registry) and included by the scoped
     * platform (e3 `ui()` tasks) so a decoded handle re-binds to whatever runtime
     * resolves the primitives on the decode side. The host effects (launch /
     * channel reads + reactive tracking) live here, keyed only on the plain-data
     * function name; the output type rides as a type-arg.
     */
    buildPrimitives(): PlatformFunction[] {
        // eslint-disable-next-line @typescript-eslint/no-this-alias
        const runtime = this;
        const resolveWorkspace = (): string => {
            if (!runtime.workspace) {
                throw new Error("Func.bind: no workspace configured — mount a provider (or call initializeFunctionApi) first");
            }
            return runtime.workspace;
        };
        const channel = (name: string): { key: string; entry: FuncEntry } => {
            const key = funcChannelKey(resolveWorkspace(), name);
            return { key, entry: runtime.entry(key) };
        };
        return [
            // call: recover per-arg input types from the ArgsStruct type-arg + the
            // values from the passed struct (field order), and the output type from O.
            // The drafts are sent as the handle's call was given them.
            FuncBindPrimitives.call.implement((argsStructType: EastTypeValue, outputType: EastTypeValue) =>
                (nameArg: unknown, argsStruct: unknown, draftsArg: unknown) => {
                    const fields = (argsStructType as { value: { name: string; type: EastTypeValue }[] }).value;
                    const obj = argsStruct as Record<string, unknown>;
                    const inputs = fields.map(f => f.type);
                    const args = fields.map(f => obj[f.name]);
                    runtime.launch(resolveWorkspace(), nameArg as string, { inputs, output: outputType }, args, [...draftsArg as FuncDraft[]]);
                    return null;
                }),
            FuncBindPrimitives.read.implement((_outputType: EastTypeValue) => (nameArg: unknown) => {
                const { key, entry } = channel(nameArg as string);
                runtime.track(key);
                return entry.result !== undefined ? some(entry.result) : none;
            }),
            // drafted: what the call that gave `read`'s result drafted; none before one has.
            FuncBindPrimitives.drafted.implement((nameArg: unknown) => {
                const { key, entry } = channel(nameArg as string);
                runtime.track(key);
                return [...entry.drafted ?? []];
            }),
            FuncBindPrimitives.status.implement((nameArg: unknown) => {
                const { key, entry } = channel(nameArg as string);
                runtime.track(key);
                return variant(entry.status, null);
            }),
            FuncBindPrimitives.error.implement((nameArg: unknown) => {
                const { key, entry } = channel(nameArg as string);
                runtime.track(key);
                return entry.status === "failed" && entry.error !== undefined
                    ? some(entry.error)
                    : none;
            }),
            FuncBindPrimitives.pending.implement((nameArg: unknown) => {
                const { key, entry } = channel(nameArg as string);
                runtime.track(key);
                return entry.status === "running";
            }),
            FuncBindPrimitives.cancel.implement((nameArg: unknown) => {
                const { key } = channel(nameArg as string);
                // The call in flight is stopped on the server too
                runtime.cancelCall(key);
                return null;
            }),
        ];
    }

    /**
     * Build the handle value for one `Func.bind` evaluation. The methods are
     * thin IR-bearing `East.function`s over {@link buildPrimitives}, capturing
     * only the function name (and the signature types via type-args) — so the
     * handle is ordinary serializable East data (issue #106).
     *
     * A handle has what its type names: one whose type has `drafted` is of a
     * function that lists `drafts`, and its `call` takes them last; any other
     * has today's call, which sends none.
     *
     * @param handleType - The instantiated handle struct type
     * @param name - The function's name in the deployed package
     * @param drafts - The records the function lists in its `drafts`, by name:
     *   what the handle's `binding` carries
     * @param reads - The records the function reads, by name, which the
     *   handle's `binding` carries too
     * @returns The handle: the cached methods, and a binding of its own
     */
    buildHandle(handleType: EastTypeValue, name: string, drafts: readonly string[], reads: readonly string[]): Record<string, unknown> {
        // Each bind is given a binding of its own: page code may change the Arrays it holds, and one
        // shared by every cached handle would then name other records for every later bind
        const binding = { name, drafts: [...drafts], reads: [...reads] };
        // Compiled-handle cache (issue #106 perf): the function's name, the records it lists and reads
        // and the handle's form fix the method IRs, which are identical across renders; methods resolve
        // api/ws live. The key is plain text, read with no East value printed on a bind's per-frame path;
        // no name e3 makes holds a NUL or is empty, and the empty part stands between the two lists.
        const cacheKey = [takesDrafts(handleType) ? "drafts" : "plain", name, ...drafts, "", ...reads].join("\u0000");
        const cached = this.handleCache.get(cacheKey);
        if (cached) return { ...cached, binding };

        const sig = signatureOfFuncHandleType(handleType);
        const inputsEast = sig.inputs.map(t => fromEastTypeValue(t));
        const outputEast = fromEastTypeValue(sig.output);
        // Bundle the N positional call-args into one struct so a single
        // fixed-arity primitive can carry them (call is otherwise variadic).
        const ArgsStruct = StructType(inputsEast.map((t, i): readonly [string, EastType] => [`arg${i}`, t]));
        const nameExpr = East.value(name, StringType);
        const platform = this.buildPrimitives();
        const { call, read, drafted, status, error, pending, cancel } = FuncBindPrimitives;

        const methods: Record<string, unknown> = {
            // A drafted handle's call takes its drafts after the arguments; any
            // other sends none, and the function reads the workspace as saved.
            call: East.compile(East.function(sig.drafts ? [...inputsEast, DraftsType] : inputsEast, NullType, ($, ...taken) => {
                const args = sig.drafts ? taken.slice(0, -1) : taken;
                const obj: Record<string, unknown> = {};
                args.forEach((a, i) => { obj[`arg${i}`] = a; });
                const sent = sig.drafts ? taken[taken.length - 1] : East.value([], DraftsType);
                $.return(call([ArgsStruct, outputEast], nameExpr, East.value(obj as never, ArgsStruct), sent as never));
            }), platform),
            read: East.compile(East.function([], OptionType(outputEast), ($) => {
                $.return(read([outputEast], nameExpr));
            }), platform),
            ...(sig.drafts && {
                drafted: East.compile(East.function([], ArrayType(FuncDraftedType), ($) => {
                    $.return(drafted(nameExpr));
                }), platform),
            }),
            status: East.compile(East.function([], FuncStatusType, ($) => {
                $.return(status(nameExpr));
            }), platform),
            error: East.compile(East.function([], OptionType(FuncErrorType), ($) => {
                $.return(error(nameExpr));
            }), platform),
            pending: East.compile(East.function([], BooleanType, ($) => {
                $.return(pending(nameExpr));
            }), platform),
            cancel: East.compile(East.function([], NullType, ($) => {
                $.return(cancel(nameExpr));
            }), platform),
        };
        this.handleCache.set(cacheKey, methods);
        return { ...methods, binding };
    }

    // ----- platform building -------------------------------------------------

    /** Build a `Func.bind` PlatformFunction bound to this runtime. Pass
     *  `allowed=null` for an unscoped impl; pass a Set of function names
     *  for manifest scoping. */
    buildPlatform(allowed: ReadonlySet<string> | null): PlatformFunction {
        return funcBindPlatformFn.implement((handleType: EastTypeValue) =>
            (nameArg: unknown, draftsArg: unknown, readsArg: unknown) => {
                const name = nameArg as string;
                if (allowed && !allowed.has(name)) {
                    throw new Error(
                        `Func.bind: function "${name}" is not in this UI task's manifest — ` +
                        `bind it in the task body so derivation records it`,
                    );
                }
                return this.buildHandle(handleType, name, draftsArg as string[], readsArg as string[]);
            },
        );
    }
}

// =============================================================================
// Default process-global runtime + free-function exports.
// =============================================================================

/** Process-global runtime backing the `FuncPlatform` export. */
export const defaultFuncRuntime = new FuncRuntime();

/** Install the function API adapter + workspace — called by the React
 *  provider on mount (or by a test, or the snapshot harness). */
export function initializeFunctionApi(api: FunctionApi, workspace: string): void {
    defaultFuncRuntime.initialize(api, workspace);
}

/**
 * Tear down the function API adapter and all call state.
 *
 * @param api - Clear only while this is the installed adapter
 */
export function clearFunctionApi(api?: FunctionApi): void {
    defaultFuncRuntime.clear(api);
}

/** Global, manifest-unscoped `Func.bind` impl + its backing primitives.
 *  Registered on module load (powers the extension registry decode path). */
export const FuncPlatform: PlatformFunction[] = [
    defaultFuncRuntime.buildPlatform(null),
    ...defaultFuncRuntime.buildPrimitives(),
];

/** Build a manifest-scoped `Func.bind` implementation + its backing primitives.
 *
 *  The `function_*` primitives MUST ship with the scoped platform: e3 `ui()`
 *  tasks render through `createScoped*()` arrays (UITaskPreview), NOT the global
 *  registry, so a serialized handle's methods would otherwise decode to
 *  "Platform function 'function_call' is not available". */
export function createScopedFuncPlatform(functions: readonly string[]): PlatformFunction[] {
    return [
        defaultFuncRuntime.buildPlatform(new Set(functions)),
        ...defaultFuncRuntime.buildPrimitives(),
    ];
}

// =============================================================================
// In-memory FunctionApi — for a host with no server (the snapshot harness),
// never a test, whose calls go to e3 itself (#1380): deterministic
// implementations keyed by name; `call` round-trips arguments and results
// through the same beast2 codecs a real server uses.
// =============================================================================

/** One offline function implementation for {@link createInMemoryFunctionApi}. */
export interface InMemoryFunctionDef {
    /** Function name (what `Func.bind` is bound to). */
    name: string;
    /** The argument types a caller passes. */
    argTypes: (EastType | EastTypeValue)[];
    /** Return type. */
    outputType: EastType | EastTypeValue;
    /** The implementation — receives decoded args, returns the result
     *  value (or a promise of it). */
    fn: (...args: unknown[]) => unknown;
}

/**
 * Build an offline {@link FunctionApi} from local implementations — the
 * snapshot harness's stand-in for a deployed package. It reads no record, so
 * it has none to lay a draft over: a call that passes one ends `invalid`,
 * naming the draft, and a call that passes none runs.
 */
export function createInMemoryFunctionApi(functions: InMemoryFunctionDef[]): FunctionApi {
    const defs = functions.map(def => ({
        name: def.name,
        argTypes: def.argTypes.map(t => toEastTypeValue(t as EastType)),
        outputType: toEastTypeValue(def.outputType as EastType),
        fn: def.fn,
    }));
    return {
        async list() {
            return defs.map(def => ({
                name: def.name,
                // An offline function reads nothing of a workspace, and so
                // has no record a call could draft.
                inputs: [],
                drafts: [],
                argTypes: def.argTypes,
                outputType: def.outputType,
                runner: variant("east_node", { platforms: [], decode: variant("lazy", null) }),
            })) as unknown as FunctionSignature[];
        },
        async call(_workspace, fnName, req) {
            const def = defs.find(d => d.name === fnName);
            if (!def) throw new Error(`no in-memory function "${fnName}"`);
            const first = req.drafts[0];
            if (first !== undefined) {
                return {
                    outcome: variant("invalid", { diagnostics: [{
                        message: `${functionDraftLabel(first, 1, req.drafts.length)}: an offline function reads no record, and takes no draft`,
                        filename: none, line: none, column: none,
                    }] }),
                    stdout: "",
                    stderr: "",
                    stdoutTruncated: false,
                    stderrTruncated: false,
                    inputs: [],
                    drafts: [],
                    draftEnd: none,
                } as ExecuteResult;
            }
            const args = req.args.map((bytes, i) => decodeBeast2For(def.argTypes[i]!)(bytes));
            const value = await def.fn(...args);
            return {
                outcome: variant("success", { value: encodeBeast2For(def.outputType)(value) }),
                stdout: "",
                stderr: "",
                stdoutTruncated: false,
                stderrTruncated: false,
                // A call of values reads no dataset, drafts no record, and is ended by none.
                inputs: [],
                drafts: [],
                draftEnd: none,
            } as ExecuteResult;
        },
    };
}

// =============================================================================
// Module-load registrations — wire the default runtime into east-ui hooks.
// Tests with their own `FuncRuntime` don't use these.
// =============================================================================

registerReactiveTracker({
    id: "func-bind",
    enableTracking: () => defaultFuncRuntime.enableTracking(),
    disableTracking: () => defaultFuncRuntime.disableTracking(),
    getStore: () => ({
        subscribe: (key, cb) => defaultFuncRuntime.subscribe(key, cb),
        getKeyVersion: (key) => defaultFuncRuntime.getKeyVersion(key),
    }),
});

registerPlatformImplementation(FuncPlatform);
