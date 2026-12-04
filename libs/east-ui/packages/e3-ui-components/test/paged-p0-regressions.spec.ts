/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Unit regression tests for PagedRuntime / PagedBatches / PagedChannels / IndexedPagedRuntime
 * correctness fixes:
 * - `seekQueryText` collision resistance (`prefix: undefined` vs `prefix: ""`, delimiters)
 * - `total()` publishing from `runsAll`, `rowsAll`, and `joinAll` (preventing `total()` deadlock)
 * - `landFromCache()` aborting superseded in-flight fetches & preventing stale errors overwriting loaded data
 * - `withinAll` / `launchWithin` / `readWithin` interior-key hashing, error pin release, abort guard, and in-flight pin preservation
 * - `seekAll` metadata LRU isolated from `MAX_RETAINED_WINDOWS` decoded data windows
 * - `moveTo()` aborting old-revision fetches and `clear()` releasing `sources`
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
    ArrayType, DictType, IntegerType, SortedMap, StringType, compareFor, encodeBeast2For,
    none, some, toEastTypeValue, variant, type EastTypeValue, type option,
} from "@elaraai/east";
import type {
    DatasetFindQuery, DatasetFindResult, DatasetPage, DatasetPlacement, DatasetRows, DatasetRuns,
} from "@elaraai/e3-api-client";
import { datasetRowsType, type TreePath } from "@elaraai/e3-types";
import { PagedRuntime, MAX_RETAINED_WINDOWS, type PagedApi, type PagedSource } from "../src/platform/paged-runtime.js";
import { seekQueryText } from "../src/platform/paged/keys.js";

const DictStringInt = DictType(StringType, IntegerType);
const DictStringIntType: EastTypeValue = toEastTypeValue(DictStringInt);
const ArrayInt = ArrayType(IntegerType);
const ArrayIntType: EastTypeValue = toEastTypeValue(ArrayInt);
const encodeDict = encodeBeast2For(DictStringInt);
const encodeArray = encodeBeast2For(ArrayInt);
const encodeRows = encodeBeast2For(datasetRowsType(StringType, IntegerType));
const cmpStr = compareFor(StringType);

const WS = "ws";
const PATH: TreePath = [variant("field", "records"), variant("field", "items")];
const OTHER_PATH: TreePath = [variant("field", "records"), variant("field", "details")];
const R1 = "rev-1";
const R2 = "rev-2";

/** Deferred promise helper for deterministic async interleaving tests. */
function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
}

/** Flush microtasks so async IIFEs inside PagedRuntime settle. */
async function flush(turns = 6): Promise<void> {
    for (let i = 0; i < turns; i++) await new Promise<void>((r) => setImmediate(r));
}

/** Exposes protected inspection helpers on PagedRuntime for assertions. */
class TestPagedRuntime extends PagedRuntime {
    heldWithin(source: PagedSource) { return this.withinHeld(source); }
}

interface StubApiControls {
    api: PagedApi;
    pushRevision: (pathKey: string, hash: string | null) => void;
    handlers: {
        getPage?: PagedApi["getPage"];
        findKey?: PagedApi["findKey"];
        findKeys?: PagedApi["findKeys"];
        getRows?: PagedApi["getRows"];
        getRuns?: PagedApi["getRuns"];
        within?: PagedApi["within"];
    };
}

function makeStubApi(initialRevisions: Record<string, string | null> = { "records.items": R1, "records.details": R1 }): StubApiControls {
    const watchers = new Map<string, Set<(hash: string | null) => void>>();
    const revisions = new Map(Object.entries(initialRevisions));
    const pathKeyOf = (path: TreePath) => path.map((s) => s.value).join(".");
    const handlers: StubApiControls["handlers"] = {};
    const api: PagedApi = {
        getPage: (ws, path, win, signal) => {
            if (handlers.getPage) return handlers.getPage(ws, path, win, signal);
            const offset = "offset" in win ? win.offset : 0;
            const limit = "limit" in win ? win.limit : 1;
            const data = encodeArray(Array.from({ length: limit }, (_, i) => BigInt(offset + i)));
            return Promise.resolve<DatasetPage>({
                data, totalElements: 100, totalBytes: data.length, totalExact: true,
                segmentCount: 1, offset, count: limit, hash: win.hash ?? R1,
            });
        },
        findKey: (ws, path, query, signal) => {
            if (handlers.findKey) return handlers.findKey(ws, path, query, signal);
            return Promise.resolve<DatasetFindResult>({ found: true, row: 0, count: 1, hash: query.hash ?? R1 });
        },
        findKeys: (ws, path, query, signal) => {
            if (handlers.findKeys) return handlers.findKeys(ws, path, query, signal);
            return Promise.resolve({
                results: query.queries.map((_, i) => ({ found: true, row: i, count: 1 })),
                hash: query.hash ?? R1,
            });
        },
        getRows: (ws, path, query, signal) => {
            if (handlers.getRows) return handlers.getRows(ws, path, query, signal);
            const keys = "keys" in query ? query.keys : ['"k0"'];
            const entries = keys.map((lit, i) => ({ key: lit.replace(/^"|"$/g, ""), row: some(BigInt(i)), position: BigInt(i) }));
            return Promise.resolve<DatasetRows>({
                data: encodeRows(entries), count: entries.length, totalElements: 42, hash: query.hash ?? R1,
            });
        },
        getRuns: (ws, path, query, signal) => {
            if (handlers.getRuns) return handlers.getRuns(ws, path, query, signal);
            const count = query.runs.reduce((s, [, c]) => s + c, 0);
            const data = encodeArray(Array.from({ length: count }, (_, i) => BigInt(i)));
            return Promise.resolve<DatasetRuns>({
                data, count, runEntries: count, totalElements: 100, hash: query.hash,
            });
        },
        place: () => Promise.resolve<DatasetPlacement>({ segments: [], placed: 0, runEntries: 0, totalElements: 0, hash: R1 }),
        within: (ws, path, query, signal) => {
            if (handlers.within) return handlers.within(ws, path, query, signal);
            return Promise.resolve({ within: query.keys.map(() => true), hash: query.hash });
        },
        getRevision: (_ws, path) => Promise.resolve(revisions.get(pathKeyOf(path)) ?? null),
        watchRevision: (_ws, path, onChange) => {
            const pk = pathKeyOf(path);
            let set = watchers.get(pk);
            if (!set) { set = new Set(); watchers.set(pk, set); }
            set.add(onChange);
            return () => { set?.delete(onChange); };
        },
    };
    return {
        api,
        handlers,
        pushRevision: (pathKey, hash) => {
            revisions.set(pathKey, hash);
            for (const fn of watchers.get(pathKey) ?? []) fn(hash);
        },
    };
}

type Handle = {
    id: string;
    page: (offset: bigint, limit: bigint) => option<unknown>;
    total: () => option<bigint>;
    seek: option<(query: unknown) => option<{ found: boolean; row: bigint; count: bigint }>>;
    revision: () => option<string>;
};

async function initRuntime(stub: StubApiControls, type: EastTypeValue = ArrayIntType, path: TreePath = PATH, index: string | null = null) {
    const runtime = new TestPagedRuntime();
    runtime.setLandingFrame((apply) => { apply(); return () => {}; });
    runtime.initialize(stub.api, WS);
    const handle = runtime.buildHandle(type, path, { index, join: false }, "pinned") as unknown as Handle;
    handle.revision();
    await flush();
    const source = runtime.sourceOf(handle.id)!;
    assert.ok(source !== undefined);
    return { runtime, handle, source };
}

describe("seekQueryText collision resistance", () => {
    test("distinguishes prefix: undefined from prefix: '' on fields queries and avoids delimiter collisions", () => {
        const noPrefix = seekQueryText({ fields: ['"open"'] });
        const emptyPrefix = seekQueryText({ fields: ['"open"'], prefix: "" });
        assert.notEqual(noPrefix, emptyPrefix, "Option<String> unfiltered fields query must not collide with empty prefix");

        const singleWithNul = seekQueryText({ fields: ["a\u0000b"] });
        const twoFields = seekQueryText({ fields: ["a", "b"] });
        assert.notEqual(singleWithNul, twoFields, "embedded NUL inside a field literal must not collide with multiple fields");

        const pipeInField = seekQueryText({ fields: ["a|p=b"] });
        const fieldAndPrefix = seekQueryText({ fields: ["a"], prefix: "b" });
        assert.notEqual(pipeInField, fieldAndPrefix, "embedded pipe inside a field literal must not collide with prefix");

        const openEnd = seekQueryText({ from: ["a"] });
        const emptyEnd = seekQueryText({ from: ["a"], to: [] });
        assert.notEqual(openEnd, emptyEnd, "undefined range end must not collide with empty array");
    });

    test("seekAll caches { fields } and { fields, prefix: '' } independently", async () => {
        const stub = makeStubApi();
        let calls = 0;
        stub.handlers.findKeys = async (_ws, _path, query) => {
            calls++;
            return {
                results: query.queries.map((q) => ("fields" in q && q.prefix !== undefined
                    ? { found: true, row: 10, count: 5 }
                    : { found: true, row: 0, count: 15 })),
                hash: R1,
            };
        };
        const { runtime, source } = await initRuntime(stub, DictStringIntType);
        const qAll: DatasetFindQuery = { fields: ['"open"'] };
        const qEmptyPrefix: DatasetFindQuery = { fields: ['"open"'], prefix: "" };

        assert.equal(runtime.seekAll(source, [qAll]).type, "none");
        await flush();
        const rAll = runtime.seekAll(source, [qAll]);
        assert.equal(rAll.type, "some");
        assert.equal(rAll.value[0]!.count, 15);

        // Asking with prefix: "" must NOT hit qAll's cache entry!
        assert.equal(runtime.seekAll(source, [qEmptyPrefix]).type, "none");
        await flush();
        const rPrefix = runtime.seekAll(source, [qEmptyPrefix]);
        assert.equal(rPrefix.type, "some");
        assert.equal(rPrefix.value[0]!.count, 5);
        assert.equal(calls, 2);
    });
});

describe("total() publishing from runsAll, rowsAll, and joinAll", () => {
    test("runsAll publishes X-Total-Elements so total() resolves immediately without deadlock", async () => {
        const stub = makeStubApi();
        stub.handlers.getRuns = async () => ({
            data: encodeArray([0n, 1n, 2n]), count: 3, runEntries: 3, totalElements: 123, hash: R1,
        });
        const { runtime, handle, source } = await initRuntime(stub, ArrayIntType);
        assert.equal(handle.total().type, "none");
        assert.equal(runtime.runsAll(source, [[0, 3]]).type, "none");
        await flush();
        assert.equal(runtime.runsAll(source, [[0, 3]]).type, "some");
        // Row 0 is covered synchronously by runsAll; total() must already be known!
        assert.deepEqual(handle.total(), some(123n));
    });

    test("rowsAll publishes X-Total-Elements so total() resolves when row 0 is held by key", async () => {
        const stub = makeStubApi();
        stub.handlers.getRows = async () => ({
            data: encodeRows([{ key: "a", row: some(1n), position: 0n }]),
            count: 1, totalElements: 55, hash: R1,
        });
        const { runtime, handle, source } = await initRuntime(stub, DictStringIntType);
        assert.equal(handle.total().type, "none");
        assert.equal(runtime.rowsAll(source, ["a"]).type, "none");
        await flush();
        assert.equal(runtime.rowsAll(source, ["a"]).type, "some");
        assert.deepEqual(handle.total(), some(55n));
    });

    test("joinAll publishes X-Total-Elements onto the joined Dict's total channel", async () => {
        const stub = makeStubApi();
        stub.handlers.getRows = async () => ({
            data: encodeRows([{ key: "a", row: some(9n), position: 0n }]),
            count: 1, runEntries: 1, totalElements: 77, hash: R1,
        });
        const runtime = new TestPagedRuntime();
        runtime.setLandingFrame((apply) => { apply(); return () => {}; });
        runtime.initialize(stub.api, WS);
        const dictHandle = runtime.buildHandle(DictStringIntType, OTHER_PATH, { index: null, join: false }, "pinned") as unknown as Handle;
        const idxHandle = runtime.buildHandle(ArrayIntType, PATH, { index: "by_status", join: false }, "pinned") as unknown as Handle;
        dictHandle.revision();
        idxHandle.revision();
        await flush();
        const dictSource = runtime.sourceOf(dictHandle.id)!;
        const idxSource = runtime.sourceOf(idxHandle.id)!;

        assert.equal(dictHandle.total().type, "none");
        assert.equal(runtime.joinAll(dictSource, idxSource, [[0, 1]]).type, "none");
        await flush();
        assert.equal(runtime.joinAll(dictSource, idxSource, [[0, 1]]).type, "some");
        assert.deepEqual(dictHandle.total(), some(77n));
    });
});

describe("landFromCache aborts superseded fetches and prevents stale errors clobbering loaded channels", () => {
    test("cutting a running 1-row page from a covering window aborts the old fetch and ignores its late error", async () => {
        const stub = makeStubApi();
        const narrowReq = deferred<DatasetPage>();
        let narrowSignal: AbortSignal | undefined;
        stub.handlers.getPage = async (_ws, _path, win, signal) => {
            const limit = "limit" in win ? win.limit : 1;
            const offset = "offset" in win ? win.offset : 0;
            if (limit === 1) {
                narrowSignal = signal;
                return narrowReq.promise;
            }
            const data = encodeArray([10n, 20n, 30n, 40n, 50n]);
            return {
                data, totalElements: 5, totalBytes: data.length, totalExact: true,
                segmentCount: 1, offset, count: 5, hash: R1,
            };
        };
        const { handle } = await initRuntime(stub, ArrayIntType);
        // Launch narrow (2, 1) first — stays "running".
        assert.equal(handle.page(2n, 1n).type, "none");
        assert.ok(narrowSignal !== undefined && !narrowSignal.aborted);

        // Launch and settle covering (0, 5).
        assert.equal(handle.page(0n, 5n).type, "none");
        await flush();
        assert.equal(handle.page(0n, 5n).type, "some");

        // Re-reading (2, 1) cuts synchronously from (0, 5) via landFromCache -> aborts narrowReq!
        const cut = handle.page(2n, 1n);
        assert.deepEqual(cut, some([30n]));
        assert.equal(narrowSignal!.aborted, true, "superseded in-flight narrow fetch was aborted");

        // Even if the superseded promise rejects with a non-abort server error, (2, 1) stays loaded!
        narrowReq.reject(new Error("late 500 from superseded fetch"));
        await flush();
        assert.deepEqual(handle.page(2n, 1n), some([30n]));
    });

    test("seekAll fan-out into a running single seek channel aborts it and prevents stale failure overwrite", async () => {
        const stub = makeStubApi();
        const singleReq = deferred<DatasetFindResult>();
        let singleSignal: AbortSignal | undefined;
        stub.handlers.findKey = async (_ws, _path, _q, signal) => {
            singleSignal = signal;
            return singleReq.promise;
        };
        stub.handlers.findKeys = async () => ({
            results: [{ found: true, row: 7, count: 2 }],
            hash: R1,
        });
        const { runtime, handle, source } = await initRuntime(stub, DictStringIntType);
        assert.equal(handle.seek.type, "some");

        // Launch single seek — stays "running".
        assert.equal(handle.seek.value(variant("prefix", "ka")).type, "none");
        assert.ok(singleSignal !== undefined && !singleSignal.aborted);

        // Batch seekAll answers the same query and fans out into the single seek channel.
        assert.equal(runtime.seekAll(source, [{ prefix: "ka" }]).type, "none");
        await flush();
        assert.equal(singleSignal!.aborted, true, "single seek fetch superseded by seekAll fan-out was aborted");
        assert.deepEqual(handle.seek.value(variant("prefix", "ka")), some({ found: true, row: 7n, count: 2n }));

        // Late error on superseded single seek must not clobber loaded seek result.
        singleReq.reject(new Error("late failure"));
        await flush();
        assert.deepEqual(handle.seek.value(variant("prefix", "ka")), some({ found: true, row: 7n, count: 2n }));
    });

    test("landFromCache notifies other subscribers and coveringInFlight waiters when aborting a superseded fetch", async () => {
        const stub = makeStubApi();
        const midReq = deferred<DatasetPage>();
        stub.handlers.getPage = async (_ws, _path, win) => {
            const limit = "limit" in win ? win.limit : 1;
            const offset = "offset" in win ? win.offset : 0;
            if (offset === 0 && limit === 3) return midReq.promise;
            const data = encodeArray([10n, 20n, 30n, 40n, 50n]);
            return {
                data, totalElements: 5, totalBytes: data.length, totalExact: true,
                segmentCount: 1, offset, count: 5, hash: R1,
            };
        };
        const { runtime, handle } = await initRuntime(stub, ArrayIntType);

        // Reader B subscribes to (0, 3) (which starts midReq in flight).
        runtime.enableTracking();
        assert.equal(handle.page(0n, 3n).type, "none");
        const midKeys = [...runtime.disableTracking().keys()];
        let readerBNotified = 0;
        const unsubsB = midKeys.map((k) => runtime.subscribe(k, () => { readerBNotified++; }));

        // Reader C reads (1, 1) which sees (0, 3) via coveringInFlight and tracks (0, 3)'s channel.
        runtime.enableTracking();
        assert.equal(handle.page(1n, 1n).type, "none");
        const waiterKeys = [...runtime.disableTracking().keys()];
        let waiterCNotified = 0;
        const unsubsC = waiterKeys.map((k) => runtime.subscribe(k, () => { waiterCNotified++; }));

        // A wider window (0, 5) lands.
        assert.equal(handle.page(0n, 5n).type, "none");
        await flush();
        assert.equal(handle.page(0n, 5n).type, "some");

        // Reader A re-evaluates (0, 3): cutFromCovering -> landFromCache aborts midReq synchronously.
        assert.deepEqual(handle.page(0n, 3n), some([10n, 20n, 30n]));
        // On the next microtask, BOTH Reader B (subscriber to (0, 3)) and Reader C (coveringInFlight waiter) MUST be notified!
        await flush();
        assert.ok(readerBNotified >= 1, "second subscriber on superseded channel was notified");
        assert.ok(waiterCNotified >= 1, "coveringInFlight waiter was notified");
        assert.deepEqual(handle.page(1n, 1n), some([20n]));

        for (const u of [...unsubsB, ...unsubsC]) u();
    });
});

describe("withinAll / launchWithin / readWithin fixes", () => {
    test("distinct batches with identical first, last, and length hash to distinct channels", async () => {
        const stub = makeStubApi();
        const requested: string[][] = [];
        stub.handlers.within = async (_ws, _path, query) => {
            requested.push([...query.keys]);
            return { within: query.keys.map((k) => k.includes("YES")), hash: R1 };
        };
        const { runtime, source } = await initRuntime(stub, ArrayIntType, PATH, "by_status");
        const batchA = ["k0", "kYES", "k9"];
        const batchB = ["k0", "kNO", "k9"];

        // Launch both concurrently before either lands.
        assert.equal(runtime.withinAll(source, [[0, 10]], batchA).type, "none");
        assert.equal(runtime.withinAll(source, [[0, 10]], batchB).type, "none");
        await flush();

        assert.equal(requested.length, 2, "interior-different batches must not share a batchKey");
        assert.deepEqual(runtime.withinAll(source, [[0, 10]], batchA), some([false, true, false]));
        assert.deepEqual(runtime.withinAll(source, [[0, 10]], batchB), some([false, false, false]));
    });

    test("launchWithin releases pins on error instead of leaking them", async () => {
        const stub = makeStubApi();
        let shouldFail = false;
        stub.handlers.within = async (_ws, _path, query) => {
            if (shouldFail) throw new Error("server error 500");
            return { within: query.keys.map(() => true), hash: R1 };
        };
        const { runtime, source } = await initRuntime(stub, ArrayIntType, PATH, "by_status");
        // Seed two held answers first.
        assert.equal(runtime.withinAll(source, [[0, 5]], ["k1", "k2"]).type, "none");
        await flush();
        assert.deepEqual(runtime.withinAll(source, [[0, 5]], ["k1", "k2"]), some([true, true]));
        assert.deepEqual(runtime.heldWithin(source), { answers: 2, kept: 0, batches: 0 });

        // Ask [k1, k2, k3] — pins k1 & k2 at launch, then fails on k3.
        shouldFail = true;
        assert.equal(runtime.withinAll(source, [[0, 5]], ["k1", "k2", "k3"]).type, "none");
        await flush();
        assert.deepEqual(runtime.heldWithin(source), { answers: 2, kept: 0, batches: 0 }, "failed batch released all its pins");
    });

    test("concurrent cache-hit readWithin preserves pins of still-running batches", async () => {
        const stub = makeStubApi();
        let heldPromise: ReturnType<typeof deferred<{ within: boolean[]; hash: string }>> | undefined;
        stub.handlers.within = async (_ws, _path, query) => {
            if (query.keys.includes("k3")) {
                heldPromise = deferred();
                return heldPromise.promise;
            }
            return { within: query.keys.map(() => true), hash: R1 };
        };
        const { runtime, source } = await initRuntime(stub, ArrayIntType, PATH, "by_status");
        // Seed k1, k2.
        runtime.withinAll(source, [[0, 5]], ["k1", "k2"]);
        await flush();
        assert.deepEqual(runtime.withinAll(source, [[0, 5]], ["k1", "k2"]), some([true, true]));

        // Reader A launches [k1, k2, k3] — pins k1 & k2 while k3 is in flight.
        assert.equal(runtime.withinAll(source, [[0, 5]], ["k1", "k2", "k3"]).type, "none");
        assert.deepEqual(runtime.heldWithin(source), { answers: 2, kept: 2, batches: 1 });

        // Reader B hits cache on [k1, k2] — MUST NOT strip Reader A's in-flight pins!
        assert.deepEqual(runtime.withinAll(source, [[0, 5]], ["k1", "k2"]), some([true, true]));
        assert.deepEqual(runtime.heldWithin(source), { answers: 2, kept: 2, batches: 1 }, "in-flight batch kept its pins across concurrent cache hit");

        // Now Reader A's fetch completes and Reader A reads all 3 keys -> pins release cleanly.
        heldPromise!.resolve({ within: [true], hash: R1 });
        await flush();
        assert.deepEqual(runtime.withinAll(source, [[0, 5]], ["k1", "k2", "k3"]), some([true, true, true]));
        assert.deepEqual(runtime.heldWithin(source), { answers: 3, kept: 0, batches: 0 });
    });

    test("aborted launchWithin does not mutate held.answers or re-pin keys when the transport resolves anyway", async () => {
        const stub = makeStubApi();
        const pending = deferred<{ within: boolean[]; hash: string }>();
        stub.handlers.within = () => pending.promise;
        const { runtime, source } = await initRuntime(stub, ArrayIntType, PATH, "by_status");

        // Subscribe a reader so unsubscribing triggers abortFetch(batchKey).
        runtime.enableTracking();
        assert.equal(runtime.withinAll(source, [[0, 5]], ["k1", "k2"]).type, "none");
        const unsubs = [...runtime.disableTracking().keys()].map((k) => runtime.subscribe(k, () => {}));
        for (const u of unsubs) u();
        await flush();

        // Simulate a transport that ignores signal.aborted and resolves anyway.
        pending.resolve({ within: [true, false], hash: R1 });
        await flush();
        assert.deepEqual(runtime.heldWithin(source), { answers: 0, kept: 0, batches: 0 },
            "aborted launchWithin must neither populate held.answers nor re-pin keys");
    });
});

describe("seekAll metadata cache isolated from decoded data windows", () => {
    test("30 seekAll batches do not evict 24 loaded multi-row data windows", async () => {
        const stub = makeStubApi();
        let pageFetches = 0;
        stub.handlers.getPage = async (_ws, _path, win) => {
            pageFetches++;
            const offset = "offset" in win ? win.offset : 0;
            const limit = "limit" in win ? win.limit : 2;
            const data = encodeDict(new SortedMap(
                Array.from({ length: limit }, (_, i) => [`k${String(offset + i).padStart(4, "0")}`, BigInt(offset + i)] as const),
                cmpStr,
            ));
            return {
                data, totalElements: 200, totalBytes: data.length, totalExact: true,
                segmentCount: 1, offset, count: limit, hash: R1,
            };
        };
        const { runtime, handle, source } = await initRuntime(stub, DictStringIntType);

        // Load MAX_RETAINED_WINDOWS (24) decoded 2-row data windows.
        for (let i = 0; i < MAX_RETAINED_WINDOWS; i++) {
            assert.equal(handle.page(BigInt(i * 2), 2n).type, "none");
        }
        await flush();
        assert.equal(pageFetches, MAX_RETAINED_WINDOWS);

        // Run MAX_RETAINED_WINDOWS + 6 (30) distinct seekAll batches (e.g. facet rail choices).
        for (let b = 0; b < MAX_RETAINED_WINDOWS + 6; b++) {
            assert.equal(runtime.seekAll(source, [{ prefix: `f${b}_` }]).type, "none");
        }
        await flush();

        // All 24 decoded data windows must STILL be cached (zero additional page fetches)!
        for (let i = 0; i < MAX_RETAINED_WINDOWS; i++) {
            assert.equal(handle.page(BigInt(i * 2), 2n).type, "some", `data window ${i} survived 30 seekAll batches`);
        }
        assert.equal(pageFetches, MAX_RETAINED_WINDOWS, "no decoded data window was evicted by seekAll metadata");
    });
});

describe("moveTo abort behavior", () => {
    test("moveTo aborts in-flight fetches from the old revision", async () => {
        const stub = makeStubApi();
        const slowPage = deferred<DatasetPage>();
        let pageSignal: AbortSignal | undefined;
        stub.handlers.getPage = async (_ws, _path, _win, signal) => {
            pageSignal = signal;
            return slowPage.promise;
        };
        const { handle } = await initRuntime(stub, ArrayIntType);
        assert.equal(handle.page(0n, 10n).type, "none");
        assert.ok(pageSignal !== undefined && !pageSignal.aborted);

        // Dataset moves from R1 to R2 -> old-revision fetch is aborted immediately.
        stub.pushRevision("records.items", R2);
        assert.equal(pageSignal!.aborted, true, "old-revision fetch aborted on moveTo");
    });
});
