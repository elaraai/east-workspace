/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Tests for `PagedRuntime` — the `Data.bindPaged` platform runtime — on e3
 * itself (#1378): its default API pages, searches and looks up the revision
 * of the Data.bind examples' datasets — the rows, the counts, the lines, the
 * jobs a task generates and the work orders' record — and follows them through
 * a dataset cache's status poll, timed by a clock the test drives. What a
 * window holds is what another session wrote first; a move is another
 * session's write, reported by the next poll; a window in flight is one the
 * harness holds on its way to e3, or whose answer it holds on its way back; a
 * refusal is e3's own — a pin to content the dataset no longer holds, a dataset
 * that is no collection, an index the record does not declare, a key that does
 * not parse, an output a reset left with no value — and a failure e3 cannot
 * give is a fault at the harness's fetch. An injected clock drives the retry
 * gate rather than sleeping through it.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
    ArrayType,
    DateTimeType,
    DictType,
    IntegerType,
    OptionType,
    SortedMap,
    StringType,
    StructType,
    compareFor,
    equalFor,
    none,
    printFor,
    some,
    toEastTypeValue,
    variant,
    type EastTypeValue,
    type option,
    type ValueTypeOf,
} from "@elaraai/east";
import { PagedSourceType, PinnedSourceType, type SeekQueryType } from "@elaraai/east-ui";
import { MAX_LANDED_SEARCHES, RecordSliceSource, levelRuns, type RecordSlicePlan } from "@elaraai/east-ui/internal";
import { datasetFindKeys, datasetGetStatus, type DatasetFindQuery, type RetryOptions } from "@elaraai/e3-api-client";
import { RecordLevelType, datasetRowsType, indexWindowType, type TreePath } from "@elaraai/e3-types";
import * as ex from "@elaraai/e3-ui/examples/bind/data/data";
import type { E3Request } from "../src/e3-web.test-utils.js";
import { noise } from "../src/noise.test-utils.js";
import {
    BATCH_BOUND,
    BATCH_IN_FLIGHT,
    BATCH_TIMEOUTS,
    CUTS_BETWEEN_LOOKS,
    LONE_GAPS_MS,
    MAX_HELD_PLACEMENTS,
    MAX_RETAINED_CUTS,
    MAX_RETAINED_WINDOWS,
    MAX_WITHIN_KEYS,
    PagedRuntime,
    createDefaultPagedApi,
    pagedBatchKey,
    pagedRevisionKey,
    pagedWindowKey,
    pagedTotalKey,
    pagedSeekKey,
    setPagedRuntimeProbe,
    toFindQuery,
    type PagedApi,
    type PagedRun,
    type PagedSelector,
    type PagedSource,
} from "../src/platform/paged-runtime.js";
import type { FakeClock } from "./fixtures/fake-clock.js";
import { e3Spec } from "./fixtures/e3.js";

const h = e3Spec({ "bind/data/data": ex });

const NO_INDEX: PagedSelector = { index: null, join: false };
const keys = compareFor(StringType);

/** The rows: Integers a source pages in stream order. */
const rows = ex.previewRowsInput;
const rowsPath = rows.path;
const RowsType = ArrayType(IntegerType);
const rowsTypeValue = toEastTypeValue(RowsType);
/** The counts: a keyed source, its windows Dicts in key order. */
const counts = ex.previewCountsInput;
const countsPath = counts.path;
const Keyed = DictType(StringType, IntegerType);
const KeyedType = toEastTypeValue(Keyed);
/** The work orders: a record, read through its own keys or its queue index. */
const orders = ex.workOrders;
const ordersPath = orders.path;
const BY_STATUS: PagedSelector = { index: "by_status", join: false };
const QueueWindowType = toEastTypeValue(indexWindowType(StringType, ex.WorkQueueKey, StringType, ex.WorkOrderRow));
/** A fault e3 answers a request with, as its store would fail one. */
const DOWN = { status: 500, type: "internal", message: "the store is down" } as const;

/** Counts keyed `ja`, `ka1`–`ka3`, `kb`: three keys under `ka`, and `kb` one row after them. */
const KEYED_COUNTS = new SortedMap([["ja", 1n], ["ka1", 2n], ["ka2", 3n], ["ka3", 4n], ["kb", 5n]], keys);

/** A runtime whose `now()` is driven by the test. */
class TestPagedRuntime extends PagedRuntime {
    public clockMs = 0;
    protected override now(): number { return this.clockMs; }
}

/** Whether a request pages, or searches, a dataset — its dotted path given. */
const pages = (dataset: string) => (request: E3Request) => request.kind === "page" && request.dataset === dataset;
const finds = (dataset: string) => (request: E3Request) => request.kind === "find" && request.dataset === dataset;
/** Whether a request looks a dataset's revision up. */
const lookups = (dataset: string) => (request: E3Request) => request.kind === "dataset-status" && request.dataset === dataset;

/** The window a page request asked for, as the runtime named it. */
function windowOf(request: E3Request) {
    return {
        offset: Number(request.query.get("offset")), limit: Number(request.query.get("limit")),
        ...(request.query.has("hash") && { hash: request.query.get("hash")! }),
        ...(request.query.has("index") && { index: request.query.get("index")!, join: request.query.get("join") === "true" }),
    };
}
/** The query a find request asked, as the runtime named it. */
function queryOf(request: E3Request) {
    return {
        ...(request.query.has("key") && { key: request.query.get("key")! }),
        ...(request.query.has("prefix") && { prefix: request.query.get("prefix")! }),
        ...(request.query.has("index") && { index: request.query.get("index")! }),
        ...(request.query.has("hash") && { hash: request.query.get("hash")! }),
    };
}
/** The windows of a dataset asked for so far. */
const windows = (dataset = "inputs.preview_rows") => h.requests().filter(pages(dataset)).map(windowOf);
/** The searches of a dataset asked so far. */
const searches = (dataset = "inputs.preview_counts") => h.requests().filter(finds(dataset)).map(queryOf);
/** The lookups of a dataset's revision so far. */
const looked = (dataset = "inputs.preview_rows") => h.requests().filter(lookups(dataset)).length;

/** The content hash e3 holds a dataset under now. */
async function hashOf(dataset: { readonly path: TreePath }): Promise<string> {
    const status = await datasetGetStatus(h.e3.apiUrl, h.e3.repo, h.workspace, dataset.path, h.e3.direct);
    assert.equal(status.hash.type, "some", "the dataset has a value");
    return status.hash.value!;
}

/** The handle's compiled methods — the real call path a UI takes — typed from
 *  the contract East declares for them: a paged source over the rows, and the
 *  `revision` / `refresh` a pinned handle adds. */
type PagedHandle = ValueTypeOf<ReturnType<typeof PagedSourceType<typeof RowsType>>>
    & Partial<Pick<ValueTypeOf<ReturnType<typeof PinnedSourceType<typeof RowsType>>>, "revision" | "refresh">>;
const handleOf = (
    runtime: PagedRuntime, type: EastTypeValue, path: TreePath, shape: "released" | "pinned" = "pinned",
    selector: PagedSelector = NO_INDEX,
): PagedHandle => runtime.buildHandle(type, path, selector, shape) as unknown as PagedHandle;

const callPage = (runtime: PagedRuntime, offset: bigint, limit: bigint) =>
    handleOf(runtime, rowsTypeValue, rowsPath).page(offset, limit);
const callTotal = (runtime: PagedRuntime) => handleOf(runtime, rowsTypeValue, rowsPath).total();
const callRevision = (runtime: PagedRuntime) => handleOf(runtime, rowsTypeValue, rowsPath).revision!();

/** e3's paging API over the harness's fetch, following datasets through a cache's poll timed by the clock it gives. */
function newApi(): { api: PagedApi; clock: FakeClock } {
    const { cache, clock } = h.cache();
    return { api: createDefaultPagedApi(h.e3.apiUrl, h.e3.repo, h.options, cache), clock };
}

/** A runtime over e3's paging API whose rows source has looked its revision up. */
async function known<R extends PagedRuntime>(runtime: R, read: (runtime: R) => unknown = callRevision) {
    const { api, clock } = newApi();
    runtime.initialize(api, h.workspace);
    read(runtime);
    await h.settle();
    return { runtime, api, clock };
}

/** Moves the clock on to the cache's next poll, which reports each followed dataset's hash, and settles. */
async function poll(clock: FakeClock): Promise<void> {
    clock.tickAll();
    await h.settle();
}

describe("PagedRuntime", () => {
    test("a window reads `none` while in flight, then `some` once it lands", async () => {
        await h.write(rows, [10n, 20n, 30n, 40n, 50n]);
        const R1 = await hashOf(rows);
        const { runtime } = await known(new PagedRuntime());

        // First read starts the fetch and reports "not yet".
        const held = h.e3.hold(pages("inputs.preview_rows"));
        assert.equal(callPage(runtime, 0n, 2n).type, "none");
        await held.holding;
        assert.deepEqual(windows(), [{ offset: 0, limit: 2, hash: R1 }], "the window is pinned to the revision");

        // A re-read while in flight must NOT start a second fetch.
        callPage(runtime, 0n, 2n);
        assert.equal(windows().length, 1, "an in-flight window is not refetched");

        held.release();
        await h.settle();
        const landed = callPage(runtime, 0n, 2n);
        assert.ok(landed.type === "some");
        assert.deepEqual(landed.value, [10n, 20n]);
        assert.equal(windows().length, 1, "a landed window is served from the channel");
    });

    test("an EMPTY window is `some([])` — exhausted, not loading", async () => {
        // The contract the canvas readers walk on: `none` means "ask again",
        // `some([])` means "stop". e3 answers a window past the end empty,
        // which must therefore be `some`, never `none`.
        const { runtime } = await known(new PagedRuntime());
        callPage(runtime, 100n, 10n);
        await h.settle();
        const w = callPage(runtime, 100n, 10n);
        assert.ok(w.type === "some");
        assert.equal(w.value.length, 0);
    });

    test("any landed window teaches the source's total, on its own channel", async () => {
        await h.write(rows, Array.from({ length: 37 }, (_, i) => BigInt(i)));
        const { runtime } = await known(new PagedRuntime());
        assert.equal(callTotal(runtime).type, "none");
        callPage(runtime, 0n, 2n);
        await h.settle();
        const total = callTotal(runtime);
        assert.ok(total.type === "some");
        assert.equal(total.value, 37n);
    });

    test("a settling window notifies its own key, and the total's", async () => {
        const R1 = await hashOf(rows);
        const { runtime } = await known(new PagedRuntime());
        let windowHits = 0;
        let totalHits = 0;
        runtime.subscribe(pagedWindowKey(h.workspace, rowsPath, R1, 0, 2), () => { windowHits += 1; });
        runtime.subscribe(pagedTotalKey(h.workspace, rowsPath, R1), () => { totalHits += 1; });

        callPage(runtime, 0n, 2n);
        // The launch itself must stay silent: the read that triggers it runs
        // inside a render pass, and notifying there re-enters the renderer.
        assert.equal(windowHits, 0, "launch must not notify");
        assert.equal(totalHits, 0, "launch must not notify");

        await h.settle();
        assert.equal(windowHits, 1);
        assert.equal(totalHits, 1);
    });

    test("reads register the revision, window and total keys for reactive tracking", async () => {
        const R1 = await hashOf(rows);
        const { runtime } = await known(new PagedRuntime());
        runtime.enableTracking();
        callPage(runtime, 0n, 2n);
        callTotal(runtime);
        const tracked = runtime.disableTracking();
        assert.ok(tracked.has(pagedRevisionKey(h.workspace, rowsPath)), "revision key tracked, so a move re-fires the read");
        assert.ok(tracked.has(pagedWindowKey(h.workspace, rowsPath, R1, 0, 2)), "window key tracked");
        assert.ok(tracked.has(pagedTotalKey(h.workspace, rowsPath, R1)), "total key tracked");
        for (const [key, version] of tracked) assert.equal(version, runtime.getKeyVersion(key), `${key} at its version as read: a launch never moves one`);
        await h.settle();
    });

    test("a failed window throws its reason, and a read after the gap fetches it again", async () => {
        const { runtime } = await known(new TestPagedRuntime());
        const recover = h.e3.fail(pages("inputs.preview_rows"), DOWN);
        assert.equal(callPage(runtime, 0n, 2n).type, "none");
        await h.settle();

        // A failure is not "in flight": a view must see it, not spin.
        assert.throws(() => callPage(runtime, 0n, 2n), /inputs\.preview_rows: internal: the store is down/);
        runtime.clockMs = 500;
        assert.throws(() => callPage(runtime, 0n, 2n), /internal/, "still failed inside the gap");
        assert.equal(windows().length, 1, "retry suppressed inside the gap");

        // Past the gap: the read fetches again, and is in flight until it lands.
        recover();
        runtime.clockMs = 5000;
        assert.equal(callPage(runtime, 0n, 2n).type, "none");
        assert.equal(windows().length, 2, "retry allowed after the gap");
        await h.settle();
        assert.equal(callPage(runtime, 0n, 2n).type, "some");
    });

    test("a `dataset_not_pageable` failure keeps throwing, never refetched, until the source moves", async () => {
        // The threshold is a Float: e3 pages no such dataset.
        const thresholdPath = ex.thresholdInput.path;
        const type = toEastTypeValue(ArrayType(IntegerType));
        const { runtime, clock } = await known(new TestPagedRuntime(), (r) => handleOf(r, type, thresholdPath).revision!());
        handleOf(runtime, type, thresholdPath).page(0n, 2n);
        await h.settle();

        runtime.clockMs = 60_000;
        assert.throws(() => handleOf(runtime, type, thresholdPath).page(0n, 2n), /dataset_not_pageable/);
        assert.equal(windows("inputs.threshold").length, 1, "no retry can help while the content is the same");

        await h.write(ex.thresholdInput, 75);
        await poll(clock);
        assert.equal(handleOf(runtime, type, thresholdPath).page(0n, 2n).type, "none", "another snapshot is asked afresh");
        assert.equal(windows("inputs.threshold").length, 2);
    });

    test("an `index_not_found` failure keeps throwing, never refetched, until the source moves", async () => {
        const missing: PagedSelector = { index: "no_such_index", join: false };
        const read = (r: PagedRuntime) => handleOf(r, QueueWindowType, ordersPath, "pinned", missing);
        const { runtime, clock } = await known(new TestPagedRuntime(), (r) => read(r).revision!());
        read(runtime).page(0n, 2n);
        await h.settle();

        runtime.clockMs = 60_000;
        assert.throws(() => read(runtime).page(0n, 2n), /index_not_found/);
        assert.equal(windows("records.work_orders").length, 1, "no retry can help while the content is the same");

        const held = await h.read(orders);
        await h.patch(orders, new SortedMap([...held].map(([id, order]) => [id, id === "WO-1001" ? { ...order, crew: "Mech B" } : order] as const), keys));
        await poll(clock);
        assert.equal(read(runtime).page(0n, 2n).type, "none", "another snapshot is asked afresh");
        assert.equal(windows("records.work_orders").length, 2);
    });

    test("a `dataset_not_indexed` failure — a collection an older e3 stored as one blob — keeps throwing, never refetched, until the source moves", async () => {
        // This e3 stores every collection as segments, so its refusal of one blob is a fault at the harness's fetch.
        const { runtime, clock } = await known(new TestPagedRuntime());
        const stop = h.e3.fail(pages("inputs.preview_rows"), { status: 400, type: "dataset_not_indexed", message: "the collection is stored as one blob" });
        callPage(runtime, 0n, 2n);
        await h.settle();

        runtime.clockMs = 60_000;
        assert.throws(() => callPage(runtime, 0n, 2n), /dataset_not_indexed/);
        assert.equal(windows().length, 1, "no retry can help while the content is the same");

        stop();
        await h.write(rows, [7n]);
        await poll(clock);
        assert.equal(callPage(runtime, 0n, 2n).type, "none", "another snapshot is asked afresh");
        assert.equal(windows().length, 2);
    });

    test("a window that does not decode as the source's type keeps throwing", async () => {
        const { runtime } = await known(new TestPagedRuntime());
        // The rows are Integers, bound here as rows of another type.
        const handle = handleOf(runtime, toEastTypeValue(ArrayType(StructType({ n: IntegerType }))), rowsPath);
        handle.page(0n, 2n);
        await h.settle();

        runtime.clockMs = 60_000;
        assert.throws(() => handle.page(0n, 2n), /does not decode as the source's type/);
        assert.equal(windows().length, 1, "never refetched");
    });

    test("windows are per (offset, limit) — different windows are different channels", async () => {
        await h.write(rows, [10n, 20n, 30n, 40n]);
        const R1 = await hashOf(rows);
        const { runtime } = await known(new PagedRuntime());

        callPage(runtime, 0n, 2n);
        callPage(runtime, 2n, 2n);
        assert.equal(windows().length, 2);
        assert.deepEqual(windows()[1], { offset: 2, limit: 2, hash: R1 });
        await h.settle();

        const w0 = callPage(runtime, 0n, 2n);
        const w1 = callPage(runtime, 2n, 2n);
        assert.ok(w0.type === "some" && w1.type === "some");
        assert.deepEqual(w0.value, [10n, 20n]);
        assert.deepEqual(w1.value, [30n, 40n]);
    });

    test("the compiled-handle cache keys on TYPE and shape as well as path", () => {
        // The window decoder is baked from the source type, so a path re-bound
        // at a different type (a redeployed dataset) must not be handed the
        // handle compiled against the old one.
        const runtime = new PagedRuntime();
        runtime.initialize(newApi().api, h.workspace);

        const a = handleOf(runtime, rowsTypeValue, rowsPath);
        assert.equal(a, handleOf(runtime, rowsTypeValue, rowsPath), "same (type, path, shape) is cached");

        const otherType = toEastTypeValue(ArrayType(StructType({ id: StringType, n: IntegerType })));
        assert.notEqual(a, handleOf(runtime, otherType, rowsPath), "a different source type must not reuse the handle");

        const released = handleOf(runtime, rowsTypeValue, rowsPath, "released");
        assert.notEqual(a, released, "the released shape is its own handle");
        assert.equal(released.id, a.id, "both shapes carry the source's identity");
        assert.equal("revision" in released, false, "the released handle has no revision");
        assert.equal("refresh" in released, false, "the released handle has no refresh");
    });

    test("no paging service is a named, ACTIONABLE error — not a silent none", () => {
        // With the offline stand-in deleted (#573) this IS the offline path: a
        // paged bind rendered outside a workspace must say so and say what to
        // do, rather than hand back `none` and spin behind an empty canvas.
        const runtime = new PagedRuntime();
        const call = (): unknown => callPage(runtime, 0n, 2n);
        assert.throws(call, /no paging service/, "names the missing capability");
        assert.throws(call, /live workspace/, "names where it does resolve");
        assert.throws(call, /Data\.bind/, "names the whole-value alternative");
    });

    test("clear() drops the api, the workspace, every window and every watch", async () => {
        const { runtime, clock } = await known(new PagedRuntime());
        callPage(runtime, 0n, 2n);
        await h.settle();
        assert.equal(callPage(runtime, 0n, 2n).type, "some");
        assert.equal(clock.intervals.length, 1, "the dataset is followed: its cache polls");

        runtime.clear();
        assert.equal(clock.intervals.length, 0, "the dataset is no longer followed");
        assert.throws(() => callPage(runtime, 0n, 2n), /no paging service/);
    });

    test("clear(api) leaves an adapter another provider installed in place", async () => {
        const R1 = await hashOf(rows);
        const first = newApi();
        const second = newApi();
        const runtime = new PagedRuntime();
        runtime.initialize(first.api, h.workspace);
        runtime.initialize(second.api, h.workspace);

        runtime.clear(first.api);
        callRevision(runtime);
        await h.settle();
        assert.equal(callRevision(runtime).value, R1, "the second adapter still serves");
        assert.equal(looked(), 1);

        runtime.clear(second.api);
        assert.throws(() => callPage(runtime, 0n, 2n), /no paging service/);
    });
});

/** A keyed source's handle, typed from the contract East declares. */
type KeyedHandle = ValueTypeOf<ReturnType<typeof PagedSourceType<typeof Keyed>>>;

describe("PagedRuntime — a window a landed one covers (#1217)", () => {
    test("is answered from it — the same rows at the same revision, nothing fetched, one identity", async () => {
        await h.write(rows, Array.from({ length: 10 }, (_, i) => BigInt(i * 10)));
        const { runtime } = await known(new PagedRuntime());
        callPage(runtime, 0n, 4n);
        await h.settle();

        // A sheet's read of one entry it is about to draft, beside the window it draws.
        const cut = callPage(runtime, 1n, 2n);
        assert.ok(cut.type === "some");
        assert.equal(equalFor(RowsType)(cut.value, [10n, 20n]), true);
        assert.equal(windows().length, 1, "no fetch of its own");
        const again = callPage(runtime, 1n, 2n);
        assert.ok(again.type === "some");
        assert.equal(again.value, cut.value, "the answer is kept in its own channel");
        assert.deepEqual(callTotal(runtime), some(10n));
    });

    test("over a keyed source, a Dict's entries in key order", async () => {
        await h.write(counts, new SortedMap([["a", 1n], ["b", 2n], ["c", 3n], ["d", 4n]], keys));
        const keyed = (r: PagedRuntime) => r.buildHandle(KeyedType, countsPath, NO_INDEX, "pinned") as unknown as KeyedHandle & { revision: () => unknown };
        const { runtime } = await known(new PagedRuntime(), (r) => keyed(r).revision());
        keyed(runtime).page(0n, 4n);
        await h.settle();

        const cut = keyed(runtime).page(2n, 1n);
        assert.ok(cut.type === "some");
        assert.equal(equalFor(Keyed)(cut.value, new SortedMap([["c", 3n]], keys)), true);
        assert.equal(windows("inputs.preview_counts").length, 1);
    });

    test("a window covers what it holds — one e3 trimmed to its page budget covers only its own count", async () => {
        // Lines of incompressible text, each over a third of e3's 4 MiB page budget: a window of four is trimmed to two.
        const lines = ex.previewLinesInput;
        await h.write(lines, Array.from({ length: 6 }, (_, i) => noise(1_600_000, i + 1)));
        const LinesType = toEastTypeValue(ArrayType(StringType));
        const read = (r: PagedRuntime) => handleOf(r, LinesType, lines.path);
        const R1 = await hashOf(lines);
        const { runtime } = await known(new PagedRuntime(), (r) => read(r).revision!());
        read(runtime).page(0n, 4n);
        await h.settle();
        const landed = read(runtime).page(0n, 4n);
        assert.ok(landed.type === "some");
        assert.equal(landed.value.length, 2, "asked for four, trimmed to two");

        assert.equal(read(runtime).page(1n, 1n).type, "some", "inside what it holds");
        assert.equal(windows("inputs.preview_lines").length, 1);
        assert.equal(read(runtime).page(1n, 2n).type, "none", "past what it holds: fetched");
        assert.deepEqual(windows("inputs.preview_lines")[1], { offset: 1, limit: 2, hash: R1 });
        await h.settle();
    });

    test("a window of another index, or of another snapshot, answers nothing", async () => {
        const OrdersType = toEastTypeValue(orders.type);
        const primary = (r: PagedRuntime) => handleOf(r, OrdersType, ordersPath);
        const R1 = await hashOf(orders);
        const { runtime, clock } = await known(new PagedRuntime(), (r) => primary(r).revision!());
        primary(runtime).page(0n, 4n);
        await h.settle();

        const byStatus = handleOf(runtime, QueueWindowType, ordersPath, "pinned", BY_STATUS);
        assert.equal(byStatus.page(1n, 2n).type, "none", "an index's rows are another row space");
        assert.deepEqual(windows("records.work_orders")[1], { offset: 1, limit: 2, hash: R1, index: "by_status", join: false });
        await h.settle();

        assert.equal(primary(runtime).page(1n, 2n).type, "some");
        const held = await h.read(orders);
        await h.patch(orders, new SortedMap([...held].map(([id, order]) => [id, id === "WO-1002" ? { ...order, crew: "Elec" } : order] as const), keys));
        const R2 = await hashOf(orders);
        await poll(clock);
        assert.equal(primary(runtime).page(1n, 2n).type, "none", "a move drops the window and its cut");
        assert.deepEqual(windows("records.work_orders").at(-1), { offset: 1, limit: 2, hash: R2 });
        await h.settle();
    });

    test("a window one in flight covers waits on it, asking nothing of its own, and is cut from it as it lands (#1596)", async () => {
        await h.write(rows, Array.from({ length: 10 }, (_, i) => BigInt(i * 10)));
        const R1 = await hashOf(rows);
        const { runtime } = await known(new PagedRuntime());
        const held = h.e3.hold(pages("inputs.preview_rows"));
        assert.equal(callPage(runtime, 0n, 4n).type, "none");
        await held.holding;
        // A sheet's row check reads a row of a window being read again, after a Save: it waits on that window, which
        // re-fires it as it lands.
        runtime.enableTracking();
        assert.equal(callPage(runtime, 2n, 1n).type, "none");
        assert.ok(runtime.disableTracking().has(pagedWindowKey(h.workspace, rowsPath, R1, 0, 4)), "it tracks the window it waits on");
        await h.settle();
        assert.deepEqual(windows(), [{ offset: 0, limit: 4, hash: R1 }], "nothing asked of its own");
        // A window the one in flight holds only part of is asked for.
        assert.equal(callPage(runtime, 3n, 2n).type, "none");
        await h.settle();
        assert.deepEqual(windows().at(-1), { offset: 3, limit: 2, hash: R1 });
        held.release();
        await h.settle();
        const cut = callPage(runtime, 2n, 1n);
        assert.ok(cut.type === "some");
        assert.equal(equalFor(RowsType)(cut.value, [20n]), true);
        assert.equal(windows().length, 2, "the row is cut from the window that landed");
    });
});

describe("PagedRuntime — snapshots", () => {
    test("revision reads `none` until found, then the dataset's hash, and every read carries it", async () => {
        const R1 = await hashOf(rows);
        const runtime = new PagedRuntime();
        runtime.initialize(newApi().api, h.workspace);

        const held = h.e3.hold(lookups("inputs.preview_rows"));
        assert.equal(callRevision(runtime).type, "none", "being found");
        assert.equal(callPage(runtime, 0n, 2n).type, "none");
        await held.holding;
        assert.equal(windows().length, 0, "nothing is fetched before the revision is known");
        assert.equal(looked(), 1, "one lookup serves every read of the dataset");
        held.release();
        await h.settle();

        assert.deepEqual(callRevision(runtime), some(R1));
        callPage(runtime, 0n, 2n);
        assert.equal(windows()[0]!.hash, R1);
        await h.settle();
    });

    test("every bind of one dataset shares its snapshot, an index read included", async () => {
        const R1 = await hashOf(orders);
        const byStatus = (r: PagedRuntime) => handleOf(r, QueueWindowType, ordersPath, "pinned", BY_STATUS);
        const { runtime, clock } = await known(new PagedRuntime(), (r) => handleOf(r, toEastTypeValue(orders.type), ordersPath).revision!());

        assert.deepEqual(byStatus(runtime).revision!(), some(R1), "an index read is pinned to the record's state hash");
        byStatus(runtime).page(0n, 2n);
        assert.deepEqual(windows("records.work_orders")[0], { offset: 0, limit: 2, hash: R1, index: "by_status", join: false });
        assert.equal(looked("records.work_orders"), 1, "no second lookup");
        await poll(clock);
        assert.deepEqual(h.requests("status").at(-1)?.query.getAll("path"), [".records.work_orders"], "one watch follows the dataset");
    });

    test("a refused pin moves the source to the content e3 names", async () => {
        const { runtime } = await known(new PagedRuntime());
        let moves = 0;
        runtime.subscribe(pagedRevisionKey(h.workspace, rowsPath), () => { moves += 1; });

        // The window is held on its way to e3 while another session writes: e3 refuses its pin.
        const held = h.e3.hold(pages("inputs.preview_rows"));
        callPage(runtime, 0n, 2n);
        await held.holding;
        await h.write(rows, [8n, 9n]);
        const R2 = await hashOf(rows);
        held.release();
        await h.settle();

        assert.equal(moves, 1, "every read of the dataset re-fires");
        assert.deepEqual(callRevision(runtime), some(R2));
        assert.equal(looked(), 1, "e3's refusal named the content: nothing is looked up");
        assert.equal(callPage(runtime, 0n, 2n).type, "none", "a 409 is a move, not a failure");
        assert.equal(windows()[1]!.hash, R2, "the window is fetched again, pinned to the new content");
        await h.settle();
    });

    test("a refusal that names no content looks the revision up", async () => {
        const { runtime } = await known(new PagedRuntime());
        // Another session writes, so e3 refuses the window's pin; its refusal arrives without the header naming the
        // content, as through a proxy that drops it.
        const stop = h.e3.fail(pages("inputs.preview_rows"), "untagged");
        await h.write(rows, [8n, 9n]);
        const R2 = await hashOf(rows);
        callPage(runtime, 0n, 2n);
        await h.settle();
        stop();

        assert.equal(looked(), 2);
        assert.deepEqual(callRevision(runtime), some(R2));
    });

    test("the source follows its dataset: a new hash moves it, the same hash changes nothing", async () => {
        await h.write(rows, [1n]);
        const { runtime, clock } = await known(new PagedRuntime());
        callPage(runtime, 0n, 2n);
        await h.settle();
        let moves = 0;
        runtime.subscribe(pagedRevisionKey(h.workspace, rowsPath), () => { moves += 1; });

        await poll(clock);
        assert.equal(moves, 0, "a report of the content it holds changes nothing");
        assert.equal(callPage(runtime, 0n, 2n).type, "some");

        await h.write(rows, [2n]);
        const R2 = await hashOf(rows);
        await poll(clock);
        assert.equal(moves, 1);
        assert.equal(callTotal(runtime).type, "none", "the old snapshot's total is gone");
        assert.equal(callPage(runtime, 0n, 2n).type, "none", "the old snapshot's window is never served");
        assert.equal(windows()[1]!.hash, R2);
        await h.settle();
        const fresh = callPage(runtime, 0n, 2n);
        assert.ok(fresh.type === "some");
        assert.deepEqual(fresh.value, [2n]);
    });

    test("a window in flight when the source moves never lands in the new snapshot", async () => {
        await h.write(rows, [1n]);
        const { runtime, clock } = await known(new PagedRuntime());
        // e3 answers each window, and its answer is held on its way back.
        const answers = h.e3.holdAnswers(pages("inputs.preview_rows"));
        callPage(runtime, 0n, 2n);             // pinned to R1, answered, held
        await answers.holding;

        await h.write(rows, [2n]);
        await poll(clock);
        callPage(runtime, 0n, 2n);             // pinned to R2, in flight
        answers.releaseOne();                  // R1's answer arrives late
        await h.settle();
        assert.equal(callPage(runtime, 0n, 2n).type, "none", "R1's answer is dropped");
        assert.equal(callTotal(runtime).type, "none", "R1's total is dropped");

        answers.release();
        await h.settle();
        const fresh = callPage(runtime, 0n, 2n);
        assert.ok(fresh.type === "some");
        assert.deepEqual(fresh.value, [2n]);
    });

    test("refresh(some(h)) moves to h, and refresh(none) moves to what the dataset holds", async () => {
        const R1 = await hashOf(rows);
        const { runtime } = await known(new PagedRuntime());
        const handle = handleOf(runtime, rowsTypeValue, rowsPath);

        // Another session writes; the source hears of it from the write it confirmed.
        await h.write(rows, [2n]);
        const R2 = await hashOf(rows);
        assert.equal(handle.refresh!(some(R2)), null, "returns at once");
        assert.deepEqual(handle.revision!(), some(R1), "the move is deferred out of the caller's render");
        await h.settle();
        assert.deepEqual(handle.revision!(), some(R2));

        await h.write(rows, [3n]);
        const R3 = await hashOf(rows);
        handle.refresh!(none);
        await h.settle();
        assert.equal(looked(), 2);
        assert.deepEqual(handle.revision!(), some(R3));
    });

    test("a refresh that names a revision installs it only while the source still reads where it read as the refresh was asked: moved meanwhile, it follows the dataset instead, and is never stepped back to the revision named", async () => {
        const R1 = await hashOf(rows);
        const { runtime } = await known(new PagedRuntime());
        const handle = handleOf(runtime, rowsTypeValue, rowsPath);
        await h.write(rows, [2n]);
        const R2 = await hashOf(rows);
        // Two answers in one turn, both asked while the source reads at R1: the one that names where the dataset is
        // now, then one that names a revision the dataset has left. The first moves the source before the second's turn.
        handle.refresh!(some(R2));
        handle.refresh!(some(R1));
        assert.deepEqual(handle.revision!(), some(R1), "each move is deferred out of the caller's render");
        await h.settle();
        // Installed, the second would put the source back at R1, a state the dataset has left, until a read pinned
        // there is refused or the next poll tells it where the dataset is. It looked the dataset's state up instead.
        assert.deepEqual(handle.revision!(), some(R2));
        assert.equal(looked(), 2, "the revision as the source first read, and the lookup the second refresh made");
    });

    test("a source put at a revision by evidence of its own is brought to the dataset's state by the next poll, though the dataset is back under the hash the source was last told of", async () => {
        // A Save's answer names the state it committed, and the source is put there. Another session has by then put
        // the dataset back as it was: under the hash it had, the one the source's follower last told it. Told a hash
        // only where it differs from the last one told, the source heard nothing more, and stayed at the Save's state
        // until the dataset next changed — e3 refuses a read pinned there, but a browser answers one it kept by itself.
        const R1 = await hashOf(rows);
        const began = await h.read(rows);
        const { runtime, clock } = await known(new PagedRuntime());
        const handle = handleOf(runtime, rowsTypeValue, rowsPath);
        await poll(clock);
        assert.deepEqual(handle.revision!(), some(R1));

        await h.write(rows, [2n]);
        const R2 = await hashOf(rows);
        handle.refresh!(some(R2));
        await h.settle();
        assert.deepEqual(handle.revision!(), some(R2));

        await h.write(rows, began);
        assert.equal(await hashOf(rows), R1);
        await poll(clock);
        assert.deepEqual(handle.revision!(), some(R1), "told the dataset's hash, though it is the one it was last told");
    });

    test("a dataset with no value reads `none` and fetches nothing until a value lands", async () => {
        // The workspace as a deploy leaves it: the jobs a task generates have no value until the dataflow runs.
        await h.unrun();
        const jobs = ex.jobsTask.output;
        const JobsType = toEastTypeValue(jobs.type);
        const read = (r: PagedRuntime) => handleOf(r, JobsType, jobs.path);
        const { runtime, clock } = await known(new PagedRuntime(), (r) => read(r).revision!());

        assert.equal(read(runtime).revision!().type, "none");
        assert.equal(read(runtime).page(0n, 2n).type, "none");
        assert.equal(read(runtime).total().type, "none");
        assert.equal(windows("tasks.jobs.output").length, 0);

        await h.run();
        const R1 = await hashOf(jobs);
        await poll(clock);
        assert.deepEqual(read(runtime).revision!(), some(R1));
        read(runtime).page(0n, 2n);
        assert.equal(windows("tasks.jobs.output")[0]!.hash, R1);
        await h.settle();
    });

    test("a pinned read answered `dataset_unassigned` moves the source to no snapshot", async () => {
        const jobs = ex.jobsTask.output;
        const JobsType = toEastTypeValue(jobs.type);
        const read = (r: PagedRuntime) => handleOf(r, JobsType, jobs.path);
        const { runtime } = await known(new PagedRuntime(), (r) => read(r).revision!());
        // The window is held on its way to e3 while the workspace is reset: the jobs have no value when it arrives.
        const held = h.e3.hold(pages("tasks.jobs.output"));
        read(runtime).page(0n, 2n);
        await held.holding;
        await h.unrun();
        held.release();
        await h.settle();

        assert.equal(read(runtime).revision!().type, "none");
        assert.equal(read(runtime).page(0n, 2n).type, "none", "no value is `none`, not a failure");
        assert.equal(windows("tasks.jobs.output").length, 1);
        assert.equal(looked("tasks.jobs.output"), 1, "e3's refusal said the output has no value: nothing is looked up");
    });

    test("a failed lookup throws its reason until a read after the gap looks again", async () => {
        const R1 = await hashOf(rows);
        // The store is down: the lookup fails, and so does the cache's status poll, which would report the hash at once.
        const recover = h.e3.fail((request) => lookups("inputs.preview_rows")(request) || request.kind === "status", DOWN);
        const runtime = new TestPagedRuntime();
        runtime.initialize(newApi().api, h.workspace);

        assert.equal(callPage(runtime, 0n, 2n).type, "none");
        await h.settle();
        assert.throws(() => callPage(runtime, 0n, 2n), /internal: the store is down/);
        assert.throws(() => callRevision(runtime), /internal/);
        assert.equal(looked(), 1);

        recover();
        runtime.clockMs = 5000;
        assert.equal(callPage(runtime, 0n, 2n).type, "none");
        await h.settle();
        assert.equal(looked(), 2);
        assert.deepEqual(callRevision(runtime), some(R1));
    });

    test("a dataset its readers have all let go is no longer followed — and a read follows it again", async () => {
        const { runtime, clock } = await known(new PagedRuntime());
        /** One reader's run, as a view's: read under tracking, then subscribe
         *  to what the read tracked. Returns what lets it all go. */
        const read = (): (() => void) => {
            runtime.enableTracking();
            callPage(runtime, 0n, 2n);
            const unsubs = [...runtime.disableTracking().keys()].map((key) => runtime.subscribe(key, () => {}));
            return () => { for (const unsub of unsubs) unsub(); };
        };
        let reader = read();
        await h.settle();
        assert.equal(clock.intervals.length, 1, "the dataset is followed");

        // A reader running again lets every key go before it subscribes again.
        reader();
        reader = read();
        await h.settle();
        assert.equal(clock.intervals.length, 1, "a reader re-subscribing keeps the dataset followed");

        // The last reader goes: once that is done, nothing follows the dataset.
        reader();
        assert.equal(clock.intervals.length, 1, "not inside the task that let it go");
        await h.settle();
        assert.equal(clock.intervals.length, 0, "nothing reads it: nothing follows it");

        // Another session writes meanwhile. A read follows it again, and serves what its snapshot delivered.
        await h.write(rows, [5n]);
        const R2 = await hashOf(rows);
        reader = read();
        assert.equal(clock.intervals.length, 1);
        assert.equal(callPage(runtime, 0n, 2n).type, "some", "the landed window stayed");
        assert.equal(windows().length, 1, "nothing fetched again");
        // The dataset moved meanwhile: it moves at the first report.
        await h.settle();
        assert.equal(callPage(runtime, 0n, 2n).type, "none");
        assert.equal(windows()[1]!.hash, R2);
        reader();
        await h.settle();
    });

    test("a released handle is pinned, follows and fails like a pinned one", async () => {
        const R1 = await hashOf(rows);
        const { api, clock } = newApi();
        const runtime = new TestPagedRuntime();
        runtime.initialize(api, h.workspace);
        const released = handleOf(runtime, rowsTypeValue, rowsPath, "released");

        assert.equal(released.page(0n, 2n).type, "none");
        await h.settle();
        const stop = h.e3.fail(pages("inputs.preview_rows"), DOWN);
        released.page(0n, 2n);
        assert.equal(windows()[0]!.hash, R1, "pinned");
        await h.settle();
        assert.throws(() => released.page(0n, 2n), /internal/, "fails visibly");

        stop();
        await h.write(rows, [6n]);
        const R2 = await hashOf(rows);
        await poll(clock);
        assert.equal(released.page(0n, 2n).type, "none", "follows: the failure belonged to the old snapshot");
        assert.equal(windows()[1]!.hash, R2);
        await h.settle();
    });
});

describe("PagedRuntime — key search (#574)", () => {
    const seekOf = (runtime: PagedRuntime, type: EastTypeValue, path: TreePath = countsPath, selector: PagedSelector = NO_INDEX) => {
        const seek = handleOf(runtime, type, path, "pinned", selector).seek;
        assert.ok(seek.type === "some", "the source must declare the capability");
        return seek.value;
    };
    const callSeek = (runtime: PagedRuntime, query: ValueTypeOf<SeekQueryType>) => seekOf(runtime, KeyedType)(query);
    /** A runtime whose counts source, keyed `ja`, `ka1`–`ka3` and `kb`, has looked its revision up. */
    const keyed = async <R extends PagedRuntime>(runtime: R) => {
        await h.write(counts, KEYED_COUNTS);
        const R1 = await hashOf(counts);
        return { R1, ...await known(runtime, (r) => handleOf(r, KeyedType, countsPath).revision!()) };
    };

    test("the capability follows the DATASET's type — keyed seeks, an Array cannot", () => {
        // `datasetFindKey` binary-searches a stored collection's segment fences
        // with the key comparator; an Array has no key order to search, so the
        // handle must not advertise an affordance that can never answer.
        const runtime = new PagedRuntime();
        runtime.initialize(newApi().api, h.workspace);
        assert.equal(handleOf(runtime, KeyedType, countsPath).seek.type, "some");
        assert.equal(handleOf(runtime, rowsTypeValue, rowsPath).seek.type, "none");
    });

    test("a query reads `none` while the fences are walked, then `some(range)`", async () => {
        const { R1, runtime } = await keyed(new PagedRuntime());
        const held = h.e3.hold(finds("inputs.preview_counts"));
        const first = callSeek(runtime, variant("prefix", "ka"));
        assert.equal(first.type, "none", "in flight is `none`, never a wrong answer");
        await held.holding;
        assert.deepEqual(searches(), [{ prefix: "ka", hash: R1 }], "the search is pinned to the revision");

        // A re-read while in flight must not start a second search.
        callSeek(runtime, variant("prefix", "ka"));
        assert.equal(searches().length, 1, "an in-flight query is not re-asked");

        held.release();
        await h.settle();
        const landed = callSeek(runtime, variant("prefix", "ka"));
        assert.ok(landed.type === "some");
        assert.equal(landed.value.found, true);
        // Integers cross the boundary as bigint — the row plugs straight into a
        // window offset, which is the whole point of the shared row space.
        assert.equal(landed.value.row, 1n);
        assert.equal(landed.value.count, 3n);
        assert.equal(searches().length, 1, "an answered query is served from its channel");
    });

    test("every distinct query gets its OWN channel", async () => {
        const { R1, runtime } = await keyed(new PagedRuntime());
        callSeek(runtime, variant("prefix", "ka"));
        callSeek(runtime, variant("prefix", "kc"));
        assert.equal(searches().length, 2, "a different query is a different search");
        assert.notEqual(
            pagedSeekKey(h.workspace, countsPath, R1, { prefix: "ka" }),
            pagedSeekKey(h.workspace, countsPath, R1, { prefix: "kc" }),
        );
        // ... and a miss is an ANSWER, not an absence: it carries the insertion
        // row so a viewport can still position.
        await h.settle();
        const miss = callSeek(runtime, variant("prefix", "kc"));
        assert.ok(miss.type === "some");
        assert.equal(miss.value.found, false);
        assert.equal(miss.value.row, 5n);
    });

    test("a search answer belongs to its snapshot — a move asks again", async () => {
        const { runtime, clock } = await keyed(new PagedRuntime());
        callSeek(runtime, variant("prefix", "ka"));
        await h.settle();

        await h.write(counts, new SortedMap([...KEYED_COUNTS, ["kz", 6n]], keys));
        const R2 = await hashOf(counts);
        await poll(clock);
        assert.equal(callSeek(runtime, variant("prefix", "ka")).type, "none");
        assert.deepEqual(searches().at(-1), { prefix: "ka", hash: R2 });
        await h.settle();
    });

    test("the East query re-tags to e3's wire query — all three shapes", () => {
        // Deliberately the same three shapes, so this is a re-tagging rather
        // than a translation. The `fields` arm's East option becomes an ABSENT
        // property, which is what `exactOptionalPropertyTypes` requires.
        assert.deepEqual(toFindQuery(variant("key", '"press"')), { key: '"press"' });
        assert.deepEqual(toFindQuery(variant("prefix", "pre")), { prefix: "pre" });
        assert.deepEqual(
            toFindQuery(variant("fields", { values: ['"press"', "2"], prefix: none })),
            { fields: ['"press"', "2"] },
        );
        assert.deepEqual(
            toFindQuery(variant("fields", { values: ['"press"'], prefix: some("L") })),
            { fields: ['"press"'], prefix: "L" },
        );
    });

    test("a range re-tags with its open end omitted; open at both ends it is refused, never sent", async () => {
        assert.deepEqual(toFindQuery(variant("range", { from: ['"late"', "2"], to: ['"ok"'] })),
            { from: ['"late"', "2"], to: ['"ok"'] });
        assert.deepEqual(toFindQuery(variant("range", { from: ['"late"'], to: [] })), { from: ['"late"'] });
        assert.deepEqual(toFindQuery(variant("range", { from: [], to: ['"ok"'] })), { to: ['"ok"'] });

        // No end names no run. e3 refuses it, so the seek refuses it where it
        // was written, and nothing is fetched.
        const { runtime } = await keyed(new PagedRuntime());
        assert.throws(() => callSeek(runtime, variant("range", { from: [], to: [] })), /names no end/);
        assert.equal(searches().length, 0);
    });

    test("a failed search throws its reason and retries after the gap, exactly like a window", async () => {
        // The search chrome polls while the user types; a failing server must
        // not be hammered once per keystroke-frame.
        const { runtime } = await keyed(new TestPagedRuntime());
        const recover = h.e3.fail(finds("inputs.preview_counts"), DOWN);
        callSeek(runtime, variant("prefix", "ka"));
        await h.settle();
        assert.throws(() => callSeek(runtime, variant("prefix", "ka")), /internal/);

        runtime.clockMs = 500;
        assert.throws(() => callSeek(runtime, variant("prefix", "ka")), /internal/);
        assert.equal(searches().length, 1, "retry suppressed inside the gap");

        recover();
        runtime.clockMs = 5000;
        assert.equal(callSeek(runtime, variant("prefix", "ka")).type, "none");
        assert.equal(searches().length, 2, "retry allowed after the gap");
        await h.settle();
        assert.equal(callSeek(runtime, variant("prefix", "ka")).type, "some");
    });

    test("refresh(none) is a Retry: a failed window and a failed search are asked again at once, inside the gap; a permanent failure stays", async () => {
        // A narrowing's Retry, or a Sheet's, refreshes its source: what failed is
        // asked again now, its readers re-fired, rather than after the gap a read
        // alone waits — a revision that did not move must not leave it failed.
        const { R1, runtime } = await keyed(new TestPagedRuntime());
        const handle = handleOf(runtime, KeyedType, countsPath) as unknown as KeyedHandle & { refresh: (target: unknown) => null };
        const stopPages = h.e3.fail(pages("inputs.preview_counts"), DOWN);
        const stopFinds = h.e3.fail((request) => finds("inputs.preview_counts")(request) && request.query.get("prefix") === "ka", DOWN);
        handle.page(0n, 2n);
        callSeek(runtime, variant("prefix", "ka"));
        // A key that is no `.east` literal: e3 cannot parse it, however often it is asked.
        callSeek(runtime, variant("key", "not a literal"));
        await h.settle();
        let refired = 0;
        runtime.subscribe(pagedWindowKey(h.workspace, countsPath, R1, 0, 2), () => { refired += 1; });
        runtime.subscribe(pagedSeekKey(h.workspace, countsPath, R1, { prefix: "ka" }), () => { refired += 1; });
        assert.throws(() => handle.page(0n, 2n), /internal/);

        stopPages();
        stopFinds();
        handle.refresh(none);
        assert.throws(() => handle.page(0n, 2n), /internal/, "deferred out of the caller's render");
        await h.settle();
        assert.equal(refired, 2, "the failed window's and search's readers re-fire");
        assert.equal(runtime.clockMs, 0, "still inside the gap");
        assert.equal(handle.page(0n, 2n).type, "none", "asked again: in flight, no longer failed");
        assert.equal(callSeek(runtime, variant("prefix", "ka")).type, "none");
        assert.deepEqual([windows("inputs.preview_counts").length, searches().length], [2, 3]);
        assert.throws(() => callSeek(runtime, variant("key", "not a literal")), /key_parse_error/, "no retry can fix it");
        assert.equal(searches().length, 3, "a permanent failure is never re-asked");

        await h.settle();
        assert.equal(handle.page(0n, 2n).type, "some");
        assert.equal(callSeek(runtime, variant("prefix", "ka")).type, "some");
        // A refresh with nothing failed refetches nothing.
        handle.refresh(none);
        await h.settle();
        assert.equal(handle.page(0n, 2n).type, "some");
        assert.deepEqual([windows("inputs.preview_counts").length, searches().length], [2, 3]);
    });

    test("a key e3 cannot parse keeps throwing, never re-asked", async () => {
        const { runtime } = await keyed(new TestPagedRuntime());
        callSeek(runtime, variant("key", "not a literal"));
        await h.settle();

        runtime.clockMs = 60_000;
        assert.throws(() => callSeek(runtime, variant("key", "not a literal")), /key_parse_error/);
        assert.equal(searches().length, 1);
    });
});

describe("PagedRuntime — a burst of searches settles as one (#1360)", () => {
    // A window over an interval index is some fifty-five searches launched in
    // one pass: its reader re-fires once when they have all landed, not once a
    // search, and a read meanwhile sees each answer as it lands.
    const seekOf = (runtime: PagedRuntime, selector: PagedSelector = NO_INDEX) => {
        const seek = handleOf(runtime, KeyedType, countsPath, "pinned", selector).seek;
        assert.ok(seek.type === "some", "the source must declare the capability");
        return (prefix: string) => seek.value(variant("prefix", prefix));
    };
    const keyOf = (R1: string, prefix: string) =>
        pagedSeekKey(h.workspace, countsPath, R1, toFindQuery(variant("prefix", prefix), NO_INDEX), NO_INDEX);
    /** A runtime whose counts source, keyed `ja`, `ka1`–`ka3` and `kb`, has looked its revision up. */
    const keyed = async <R extends PagedRuntime>(runtime: R) => {
        await h.write(counts, KEYED_COUNTS);
        const R1 = await hashOf(counts);
        return { R1, ...await known(runtime, (r) => handleOf(r, KeyedType, countsPath).revision!()) };
    };

    test("searches of one source launched together re-fire their reader once, when the last lands, every version moved", async () => {
        const { R1, runtime } = await keyed(new PagedRuntime());
        const seek = seekOf(runtime);
        const prefixes = ["ka", "kb", "kc"];
        // One reader of all three, as a window's reader is of its searches.
        const seen: number[][] = [];
        const reader = () => { seen.push(prefixes.map((prefix) => runtime.getKeyVersion(keyOf(R1, prefix)))); };
        for (const prefix of prefixes) runtime.subscribe(keyOf(R1, prefix), reader);
        const held = h.e3.hold(finds("inputs.preview_counts"));
        for (const prefix of prefixes) assert.equal(seek(prefix).type, "none");
        await held.holding;
        await h.settle();
        assert.equal(searches().length, 3);

        held.releaseOne();
        held.releaseOne();
        await h.settle();
        assert.deepEqual(seen, [], "no reader re-fires while its burst is in flight");
        assert.deepEqual(seek("ka"), some({ found: true, row: 1n, count: 3n }), "an answer is read as it lands");

        held.releaseOne();
        await h.settle();
        assert.deepEqual(seen, [[1, 1, 1]], "once, after every channel's version has moved");
    });

    test("a burst with a failed member re-fires once, the failure read as it was", async () => {
        const { R1, runtime } = await keyed(new TestPagedRuntime());
        const seek = seekOf(runtime);
        let fired = 0;
        const reader = () => { fired += 1; };
        for (const prefix of ["ka", "kb"]) runtime.subscribe(keyOf(R1, prefix), reader);
        const held = h.e3.hold(finds("inputs.preview_counts"));
        h.e3.fail((request) => finds("inputs.preview_counts")(request) && request.query.get("prefix") === "ka", DOWN);
        seek("ka");
        seek("kb");
        await held.holding;
        await h.settle();

        held.releaseOne();   // ka, which fails
        await h.settle();
        assert.equal(fired, 0);
        held.releaseOne();   // kb
        await h.settle();
        assert.equal(fired, 1);
        assert.throws(() => seek("ka"), /internal/);
        assert.deepEqual(seek("kb"), some({ found: true, row: 4n, count: 1n }));
    });

    test("a member a move drops still ends its burst: what the burst answered re-fires", async () => {
        const { R1, runtime, clock } = await keyed(new PagedRuntime());
        const seek = seekOf(runtime);
        let fired = 0;
        const reader = () => { fired += 1; };
        for (const prefix of ["ka", "kb"]) runtime.subscribe(keyOf(R1, prefix), reader);
        const held = h.e3.hold(finds("inputs.preview_counts"));
        seek("ka");
        seek("kb");
        await held.holding;
        await h.settle();

        held.releaseOne();   // ka lands
        await h.settle();
        await h.write(counts, new SortedMap([...KEYED_COUNTS, ["kz", 6n]], keys));
        const R2 = await hashOf(counts);
        await poll(clock);
        held.releaseOne();   // kb, pinned to R1: refused, and dropped
        await h.settle();
        assert.equal(fired, 1, "the burst ended with its dropped member");
        assert.equal(seek("ka").type, "none", "R1's answers are never read under R2");
        assert.deepEqual(searches().at(-1), { prefix: "ka", hash: R2 });
        await h.settle();
    });

    test("a search of other rows launched in the same turn re-fires on its own", async () => {
        const R1 = await hashOf(orders);
        const OrdersType = toEastTypeValue(orders.type);
        const { runtime } = await known(new PagedRuntime(), (r) => handleOf(r, OrdersType, ordersPath).revision!());
        const primary = handleOf(runtime, OrdersType, ordersPath).seek;
        const queue = handleOf(runtime, QueueWindowType, ordersPath, "pinned", BY_STATUS).seek;
        assert.ok(primary.type === "some" && queue.type === "some");
        const fired = { primary: 0, index: 0 };
        runtime.subscribe(pagedSeekKey(h.workspace, ordersPath, R1, toFindQuery(variant("prefix", "WO-100"), NO_INDEX), NO_INDEX), () => { fired.primary += 1; });
        runtime.subscribe(pagedSeekKey(h.workspace, ordersPath, R1, toFindQuery(variant("prefix", "late"), BY_STATUS), BY_STATUS), () => { fired.index += 1; });
        // A Save's confirmation reads the record's own rows; the index is other rows.
        const held = h.e3.hold(finds("records.work_orders"));
        primary.value(variant("prefix", "WO-100"));
        queue.value(variant("prefix", "late"));
        await held.holding;
        await h.settle();
        assert.deepEqual(searches("records.work_orders"), [{ prefix: "WO-100", hash: R1 }, { prefix: "late", index: "by_status", hash: R1 }]);

        held.releaseOne();
        await h.settle();
        assert.deepEqual(fired, { primary: 1, index: 0 }, "the record's rows never wait on the index's burst");
        held.releaseOne();
        await h.settle();
        assert.deepEqual(fired, { primary: 1, index: 1 });
    });

    test("a window still re-fires as it lands, beside another in flight", async () => {
        await h.write(rows, [10n, 20n, 30n, 40n]);
        const R1 = await hashOf(rows);
        const { runtime } = await known(new PagedRuntime());
        const fired = { first: 0, second: 0 };
        runtime.subscribe(pagedWindowKey(h.workspace, rowsPath, R1, 0, 2), () => { fired.first += 1; });
        runtime.subscribe(pagedWindowKey(h.workspace, rowsPath, R1, 2, 2), () => { fired.second += 1; });
        const held = h.e3.hold(pages("inputs.preview_rows"));
        callPage(runtime, 0n, 2n);
        callPage(runtime, 2n, 2n);
        await held.holding;
        await h.settle();

        held.releaseOne();
        await h.settle();
        assert.deepEqual(fired, { first: 1, second: 0 }, "a sheet's rows appear as they arrive");
        held.releaseOne();
        await h.settle();
        assert.deepEqual(fired, { first: 1, second: 1 });
    });
});

describe("PagedRuntime — windows landing before a frame re-fire their readers together (#1398, CL9)", () => {
    /** A runtime whose frames the test draws: what applies the windows landed waits for {@link FramedPagedRuntime.frame}. */
    class FramedPagedRuntime extends PagedRuntime {
        private frames: (() => void)[] = [];
        protected override scheduleLanding(apply: () => void): () => void {
            this.frames.push(apply);
            return () => { this.frames = this.frames.filter((f) => f !== apply); };
        }
        /** Whether a frame waits to apply what landed. */
        get waiting(): boolean { return this.frames.length > 0; }
        /** Draws a frame. */
        frame(): void { for (const apply of this.frames.splice(0)) apply(); }
    }

    test("two windows landing before a frame re-fire a reader of both once, as the frame is drawn, every version moved; one landing after it, at the next", async () => {
        await h.write(rows, [10n, 20n, 30n, 40n, 50n, 60n]);
        const R1 = await hashOf(rows);
        const { runtime } = await known(new FramedPagedRuntime());
        const keysOf = [pagedWindowKey(h.workspace, rowsPath, R1, 0, 2), pagedWindowKey(h.workspace, rowsPath, R1, 2, 2), pagedWindowKey(h.workspace, rowsPath, R1, 4, 2)];
        // One reader of all three windows, as a sheet's is of the windows it draws.
        const seen: number[][] = [];
        const reader = () => { seen.push(keysOf.map((key) => runtime.getKeyVersion(key))); };
        for (const key of keysOf) runtime.subscribe(key, reader);
        const held = h.e3.hold(pages("inputs.preview_rows"));
        callPage(runtime, 0n, 2n);
        callPage(runtime, 2n, 2n);
        callPage(runtime, 4n, 2n);
        await held.holding;
        await h.settle();

        held.releaseOne();
        await h.settle();
        held.releaseOne();
        await h.settle();
        // Both have landed: each reads as it is, and nothing has re-fired before the frame.
        assert.deepEqual(callPage(runtime, 0n, 2n), some([10n, 20n]));
        assert.deepEqual(callPage(runtime, 2n, 2n), some([30n, 40n]));
        assert.deepEqual(seen, [], "no reader re-fires before the frame");
        assert.ok(runtime.waiting, "a frame waits to apply them");

        runtime.frame();
        assert.deepEqual(seen, [[1, 1, 0]], "once, as the frame is drawn, both windows' versions moved");

        held.releaseOne();
        await h.settle();
        assert.deepEqual(seen, [[1, 1, 0]], "the third waits for the next frame");
        runtime.frame();
        assert.deepEqual(seen, [[1, 1, 0], [1, 1, 1]]);
    });

    test("windows of a narrowing read by its runs, landing before a frame, re-fire a reader of both once, as the frame is drawn — as windows by offset do", async () => {
        const R1 = await hashOf(orders);
        const { runtime } = await known(new FramedPagedRuntime(), (r) => handleOf(r, toEastTypeValue(orders.type), ordersPath).revision!());
        const source = runtime.sourceOf(handleOf(runtime, QueueWindowType, ordersPath, "pinned", BY_STATUS).id);
        assert.ok(source !== undefined, "the runtime serves the handle it built");
        // A narrowing's two windows of the dispatch queue, each across two of its runs, as a record Slice reads a
        // window of a live source.
        const first: PagedRun[] = [[0, 2], [5, 2]];
        const second: PagedRun[] = [[9, 2], [14, 2]];
        const keysOf = [first, second].map((runs) => pagedBatchKey(h.workspace, ordersPath, R1, BY_STATUS, "runs", runs.map(([row, count]) => `${row}+${count}`)));
        // One reader of both, as a view's is of the windows it draws.
        const seen: number[][] = [];
        const reader = () => { seen.push(keysOf.map((key) => runtime.getKeyVersion(key))); };
        for (const key of keysOf) runtime.subscribe(key, reader);
        assert.equal(runtime.runsAll(source, first).type, "none");
        assert.equal(runtime.runsAll(source, second).type, "none");
        await h.settle();
        assert.deepEqual(h.requests("runs", "records.work_orders").length, 2);
        // Both have landed: each reads as it is, and nothing has re-fired before the frame.
        assert.equal(runtime.runsAll(source, first).type, "some");
        assert.equal(runtime.runsAll(source, second).type, "some");
        assert.deepEqual(seen, [], "no reader re-fires before the frame: never once a window");
        runtime.frame();
        assert.deepEqual(seen, [[1, 1]], "once, as the frame is drawn, both windows' versions moved");
    });

    test("a runtime with no frames to draw applies a window as it lands", async () => {
        // Node draws no frames: a reader hears each window at once.
        const R1 = await hashOf(rows);
        const { runtime } = await known(new PagedRuntime());
        let fired = 0;
        runtime.subscribe(pagedWindowKey(h.workspace, rowsPath, R1, 0, 2), () => { fired += 1; });
        callPage(runtime, 0n, 2n);
        await h.settle();
        assert.equal(fired, 1);
    });
});

describe("PagedRuntime — a read no reader waits on any longer is aborted (#1398, CL6)", () => {
    // A window that left a list's demand ring, a period a newer navigation
    // superseded: once its last reader lets it go, its request is aborted while
    // still in flight, and the channel is idle again — never failed.
    const rowsWindow = (R1: string, offset: number, limit: number) => pagedWindowKey(h.workspace, rowsPath, R1, offset, limit);
    /** A runtime whose counts source, keyed `ja`, `ka1`–`ka3` and `kb`, has looked its revision up. */
    const keyed = async () => {
        await h.write(counts, KEYED_COUNTS);
        const R1 = await hashOf(counts);
        return { R1, ...await known(new PagedRuntime(), (r) => handleOf(r, KeyedType, countsPath).revision!()) };
    };

    test("a window its last reader lets go while in flight is aborted, not failed, and a read after asks for it afresh", async () => {
        await h.write(rows, [10n, 20n, 30n, 40n, 50n]);
        const R1 = await hashOf(rows);
        const { runtime } = await known(new PagedRuntime());
        const held = h.e3.hold(pages("inputs.preview_rows"));
        const leave = runtime.subscribe(rowsWindow(R1, 0, 2), () => {});
        assert.equal(callPage(runtime, 0n, 2n).type, "none");
        await held.holding;
        const [first] = h.requests().filter(pages("inputs.preview_rows"));
        leave();
        assert.equal(first!.signal.aborted, false, "not inside the turn that let it go: a reader running again subscribes again in it");
        await h.settle();
        assert.equal(first!.signal.aborted, true, "no reader waits on it: its request is aborted");
        assert.equal(held.held, 0, "the aborted request no longer waits on e3");
        held.release();
        // Aborted is not failed: the channel is idle, and the next read asks again at once.
        assert.equal(callPage(runtime, 0n, 2n).type, "none");
        await h.settle();
        assert.deepEqual(windows(), [{ offset: 0, limit: 2, hash: R1 }, { offset: 0, limit: 2, hash: R1 }]);
        const landed = callPage(runtime, 0n, 2n);
        assert.ok(landed.type === "some");
        assert.deepEqual(landed.value, [10n, 20n]);
    });

    test("a reader running again keeps its window in flight, and so does another reader once the first goes", async () => {
        await h.write(rows, [10n, 20n, 30n, 40n, 50n]);
        const R1 = await hashOf(rows);
        const { runtime } = await known(new PagedRuntime());
        const held = h.e3.hold(pages("inputs.preview_rows"));
        let reader = runtime.subscribe(rowsWindow(R1, 0, 2), () => {});
        callPage(runtime, 0n, 2n);
        await held.holding;
        // A reader running again lets its windows go and subscribes again, in one turn.
        reader();
        reader = runtime.subscribe(rowsWindow(R1, 0, 2), () => {});
        await h.settle();
        // Another reader of the window; the first goes.
        const other = runtime.subscribe(rowsWindow(R1, 0, 2), () => {});
        reader();
        await h.settle();
        const [asked] = h.requests().filter(pages("inputs.preview_rows"));
        assert.equal(asked!.signal.aborted, false, "a reader still waits on it");
        held.release();
        await h.settle();
        const landed = callPage(runtime, 0n, 2n);
        assert.ok(landed.type === "some");
        assert.deepEqual(landed.value, [10n, 20n]);
        assert.equal(windows().length, 1, "asked once");
        other();
    });

    test("a search its reader lets go still ends its burst: the rest re-fire once the last lands", async () => {
        const { R1, runtime } = await keyed();
        const seek = handleOf(runtime, KeyedType, countsPath).seek;
        assert.ok(seek.type === "some");
        const keyOf = (prefix: string) => pagedSeekKey(h.workspace, countsPath, R1, toFindQuery(variant("prefix", prefix), NO_INDEX), NO_INDEX);
        let fired = 0;
        const leave = runtime.subscribe(keyOf("ka"), () => {});
        runtime.subscribe(keyOf("kb"), () => { fired += 1; });
        const held = h.e3.hold(finds("inputs.preview_counts"));
        seek.value(variant("prefix", "ka"));
        seek.value(variant("prefix", "kb"));
        await held.holding;
        await h.settle();
        leave();
        await h.settle();
        assert.deepEqual(h.requests().filter(finds("inputs.preview_counts")).map((request) => [request.query.get("prefix"), request.signal.aborted]),
            [["ka", true], ["kb", false]]);
        assert.equal(fired, 0, "the burst waits on its member still in flight");
        held.release();
        await h.settle();
        assert.equal(fired, 1, "the burst ended with its aborted member, and re-fired the rest");
        assert.deepEqual(seek.value(variant("prefix", "kb")), some({ found: true, row: 4n, count: 1n }));
    });

    test("a batch its reader lets go is aborted, and asked again by the next read", async () => {
        const { R1, runtime } = await keyed();
        const source = runtime.sourceOf(handleOf(runtime, KeyedType, countsPath).id);
        assert.ok(source !== undefined, "the runtime serves the handle it built");
        const queries: DatasetFindQuery[] = [{ prefix: "ka" }, { prefix: "kb" }];
        const held = h.e3.hold(finds("inputs.preview_counts"));
        // One reader's run, as a view's: read under tracking, then subscribe to what the read tracked.
        runtime.enableTracking();
        assert.equal(runtime.seekAll(source, queries).type, "none");
        const reader = [...runtime.disableTracking().keys()].map((key) => runtime.subscribe(key, () => {}));
        await held.holding;
        for (const leave of reader) leave();
        await h.settle();
        const [batch] = h.requests().filter(finds("inputs.preview_counts"));
        assert.deepEqual([batch!.method, batch!.signal.aborted], ["POST", true]);
        held.release();
        assert.equal(runtime.seekAll(source, queries).type, "none", "aborted, not failed: asked again");
        await h.settle();
        assert.deepEqual(runtime.seekAll(source, queries), some([{ found: true, row: 1, count: 3, hash: R1 }, { found: true, row: 4, count: 1, hash: R1 }]));
        assert.equal(h.requests().filter(finds("inputs.preview_counts")).length, 2);
    });

    /** A runtime that says how many membership answers it holds, and how many it keeps for their readers. */
    class HeldWithinRuntime extends PagedRuntime {
        held(source: PagedSource) { return this.withinHeld(source); }
    }
    /** A late work order's entry key in the dispatch queue, printed: its status and due date, beside its key. */
    const lateEntry = (k: string, day: number) =>
        printFor(StructType({ ik: ex.WorkQueueKey, k: StringType }))({ ik: { status: "late", due: new Date(Date.UTC(2026, 8, day)) }, k });
    /** A runtime whose work orders have looked their revision up, and the source of their dispatch queue. */
    const queued = async <R extends PagedRuntime>(runtime: R) => {
        const read = await known(runtime, (r) => handleOf(r, toEastTypeValue(orders.type), ordersPath).revision!());
        const source = read.runtime.sourceOf(handleOf(read.runtime, QueueWindowType, ordersPath, "pinned", BY_STATUS).id);
        assert.ok(source !== undefined, "the runtime serves the handle it built");
        return { ...read, source };
    };
    /** One reader's run, as a view's: read under tracking, then subscribe to what the read tracked; `leave` lets it all go. */
    const readOnce = <T>(runtime: PagedRuntime, read: () => T) => {
        runtime.enableTracking();
        const value = read();
        const unsubs = [...runtime.disableTracking().keys()].map((key) => runtime.subscribe(key, () => {}));
        return { value, leave: () => { for (const unsub of unsubs) unsub(); } };
    };

    test("a membership batch its reader lets go is aborted, and keeps nothing for it", async () => {
        const { runtime, source } = await queued(new HeldWithinRuntime());
        const LATE: readonly PagedRun[] = [[0, 5]];
        const answered = [lateEntry("WO-1008", 11), lateEntry("WO-1017", 22)];
        // Two answers land and are read: held, and kept for no batch.
        runtime.withinAll(source, LATE, answered);
        await h.settle();
        assert.equal(runtime.withinAll(source, LATE, answered).type, "some");
        assert.deepEqual(runtime.held(source), { answers: 2, kept: 0, batches: 0 });
        // A reader asks of them and of one more: its batch keeps the two it holds while it asks of the third.
        const asking = h.e3.hold((request) => request.kind === "within");
        const reader = readOnce(runtime, () => runtime.withinAll(source, LATE, [...answered, lateEntry("WO-2000", 15)]));
        assert.equal(reader.value.type, "none");
        await asking.holding;
        assert.deepEqual(runtime.held(source), { answers: 2, kept: 2, batches: 1 }, "its batch keeps what it holds for its reader");
        reader.leave();
        await h.settle();
        assert.equal(h.requests("within", "records.work_orders").at(-1)!.signal.aborted, true, "no reader waits on it: its request is aborted");
        assert.deepEqual(runtime.held(source), { answers: 2, kept: 0, batches: 0 }, "aborted, it keeps nothing for the reader that let it go");
        asking.release();
    });

    test("a placement its reader lets go is aborted, and asked again it starts afresh: never with the half the aborted one placed", async () => {
        // Twenty thousand late orders: the queue's run of them is placed a window of ten thousand entries at a time.
        await h.patch(orders, new SortedMap(Array.from({ length: 20_000 }, (_, n) => [`WO-${String(n).padStart(5, "0")}`, {
            site: "North", title: `Order ${n}`, crew: "Mech A", status: "late", due: new Date(Date.UTC(2026, 8, 1) + n * 60_000),
        }] as const), keys));
        const { runtime, source } = await queued(new PagedRuntime());
        const RUN: readonly PagedRun[] = [[0, 20_000]];
        /** Where in the runs a placement's window starts, from its body. */
        const from = (request: E3Request) => (JSON.parse(new TextDecoder().decode(request.body)) as { offset?: number }).offset ?? 0;
        // The first window lands; the second is held on its way to e3.
        const later = h.e3.hold((request) => request.kind === "place" && from(request) > 0);
        const reader = readOnce(runtime, () => runtime.placeAll(source, RUN));
        assert.equal(reader.value.type, "none");
        await later.holding;
        const half = runtime.placeAll(source, RUN);
        assert.ok(half.type === "some" && !half.value.complete && half.value.placed === 10_000, "the first window's half is placed");
        reader.leave();
        await h.settle();
        assert.equal(h.requests("place", "records.work_orders").at(-1)!.signal.aborted, true, "no reader waits on it: its request is aborted");
        later.release();
        // Its reader comes back: the placement starts again from its first window, its readers shown nothing it did not place.
        const again = readOnce(runtime, () => runtime.placeAll(source, RUN));
        assert.equal(again.value.type, "none", "the aborted placement's half is not this one's");
        await h.settle();
        const whole = runtime.placeAll(source, RUN);
        assert.ok(whole.type === "some" && whole.value.complete && whole.value.placed === 20_000);
        assert.deepEqual(h.requests("place", "records.work_orders").map(from), [0, 10_000, 0, 10_000]);
        again.leave();
    });
});

describe("PagedRuntime — several reads in one request (#1351)", () => {
    /** The dispatch queue's window: the work orders by status and due date, each carrying its title. */
    const QueueWindow = indexWindowType(StringType, ex.WorkQueueKey, StringType, ex.WorkOrderRow);
    type QueueHandle = ValueTypeOf<ReturnType<typeof PagedSourceType<typeof QueueWindow>>>;
    const queueEqual = equalFor(QueueWindow);
    const rowsEqual = equalFor(datasetRowsType(StringType, IntegerType));
    const keyedHandle = (runtime: PagedRuntime) => handleOf(runtime, KeyedType, countsPath) as unknown as KeyedHandle;
    /** The source a handle the runtime builds serves. */
    const sourceOf = (runtime: PagedRuntime, type: EastTypeValue, path: TreePath, selector: PagedSelector = NO_INDEX): PagedSource => {
        const source = runtime.sourceOf(handleOf(runtime, type, path, "pinned", selector).id);
        assert.ok(source !== undefined, "the runtime serves the handle it built");
        return source;
    };
    /** A runtime whose counts source, keyed `ja`, `ka1`–`ka3` and `kb`, has looked its revision up, and that source. */
    const keyed = async <R extends PagedRuntime>(runtime: R) => {
        await h.write(counts, KEYED_COUNTS);
        const R1 = await hashOf(counts);
        const read = await known(runtime, (r) => handleOf(r, KeyedType, countsPath).revision!());
        return { R1, ...read, source: sourceOf(read.runtime, KeyedType, countsPath) };
    };
    /** A runtime whose work orders have looked their revision up, and the source of their dispatch queue. */
    const queued = async () => {
        const read = await known(new PagedRuntime(), (r) => handleOf(r, toEastTypeValue(orders.type), ordersPath).revision!());
        const queue = handleOf(read.runtime, QueueWindowType, ordersPath, "pinned", BY_STATUS) as unknown as QueueHandle;
        return { ...read, queue, source: sourceOf(read.runtime, QueueWindowType, ordersPath, BY_STATUS) };
    };
    /**
     * Reads once under tracking, as a view's run does, and subscribes one
     * reader to every channel the read tracked.
     *
     * @returns What the read answered, and how many times its reader has re-fired since
     */
    const tracked = <T>(runtime: PagedRuntime, read: () => T) => {
        runtime.enableTracking();
        const value = read();
        let fired = 0;
        const reader = () => { fired += 1; };
        for (const key of runtime.disableTracking().keys()) runtime.subscribe(key, reader);
        return { value, fired: () => fired };
    };
    /** A batch read's JSON body. */
    const bodyOf = (request: E3Request) => JSON.parse(new TextDecoder().decode(request.body)) as { keys?: string[]; runs?: number[][] };
    /** The batch reads of the counts asked so far, by their kind. */
    const reads = (kind: E3Request["kind"], dataset = "inputs.preview_counts") => h.requests(kind, dataset);
    /** Each read of rows by key or of runs, as `[kind, pin]`, in order. */
    const pinsOf = (dataset = "inputs.preview_counts") => h.requests().filter((request) => request.dataset === dataset
        && (request.kind === "rows" || request.kind === "runs")).map((request) => [request.kind, request.query.get("hash")]);

    test("several searches are one request, pinned, whose readers re-fire once; the single searches it answered ask nothing", async () => {
        const { R1, runtime, source } = await keyed(new PagedRuntime());
        const queries: DatasetFindQuery[] = [{ prefix: "ka" }, { key: '"kb"' }, { prefix: "kc" }];
        const read = tracked(runtime, () => runtime.seekAll(source, queries));
        assert.equal(read.value.type, "none", "in flight");
        await h.settle();
        assert.equal(read.fired(), 1, "its readers re-fire once, as the answer lands");
        assert.deepEqual(reads("find").map((request) => [request.method, request.query.get("hash"), request.searches]),
            [["POST", R1, [{ prefix: "ka" }, { key: '"kb"' }, { prefix: "kc" }]]]);
        assert.deepEqual(runtime.seekAll(source, queries), some([
            { found: true, row: 1, count: 3, hash: R1 }, { found: true, row: 4, count: 1, hash: R1 }, { found: false, row: 5, count: 0, hash: R1 },
        ]));
        const seek = keyedHandle(runtime).seek;
        assert.ok(seek.type === "some");
        assert.deepEqual(seek.value(variant("prefix", "ka")), some({ found: true, row: 1n, count: 3n }));
        assert.deepEqual(seek.value(variant("key", '"kb"')), some({ found: true, row: 4n, count: 1n }));
        assert.equal(reads("find").length, 1, "a single search the batch answered is answered from it");
    });

    test("a search it holds is answered from its channel and only the rest is asked; holding them all, it asks nothing", async () => {
        const { R1, runtime, source } = await keyed(new PagedRuntime());
        const seek = keyedHandle(runtime).seek;
        assert.ok(seek.type === "some");
        seek.value(variant("prefix", "ka"));
        await h.settle();
        assert.equal(runtime.seekAll(source, [{ prefix: "ka" }, { prefix: "kb" }]).type, "none");
        await h.settle();
        assert.deepEqual(reads("find").map((request) => [request.method, request.searches]),
            [["GET", [{ prefix: "ka" }]], ["POST", [{ prefix: "kb" }]]]);
        assert.deepEqual(runtime.seekAll(source, [{ prefix: "kb" }, { prefix: "ka" }]),
            some([{ found: true, row: 4, count: 1, hash: R1 }, { found: true, row: 1, count: 3, hash: R1 }]));
        assert.equal(reads("find").length, 2, "every search held: nothing asked");
    });

    test("over an index, the batch names it once, and its rows are the index's", async () => {
        const R1 = await hashOf(orders);
        const { runtime, source } = await queued();
        const queries: DatasetFindQuery[] = [{ fields: ['"late"'] }, { fields: ['"open"'] }];
        runtime.seekAll(source, queries);
        await h.settle();
        assert.deepEqual(reads("find", "records.work_orders").map((request) => [request.query.get("index"), request.searches]),
            [["by_status", [{ fields: ['"late"'] }, { fields: ['"open"'] }]]]);
        assert.deepEqual(runtime.seekAll(source, queries),
            some([{ found: true, row: 0, count: 5, hash: R1 }, { found: true, row: 5, count: 7, hash: R1 }]), "five late orders, then seven open");
    });

    test("a failed batch throws its reason, and a read after the gap asks again", async () => {
        const { runtime, source } = await keyed(new TestPagedRuntime());
        const recover = h.e3.fail((request) => finds("inputs.preview_counts")(request) && request.method === "POST", DOWN);
        const queries: DatasetFindQuery[] = [{ prefix: "ka" }, { prefix: "kb" }];
        assert.equal(runtime.seekAll(source, queries).type, "none");
        await h.settle();
        assert.throws(() => runtime.seekAll(source, queries), /inputs\.preview_counts: internal: the store is down/);
        runtime.clockMs = 500;
        assert.throws(() => runtime.seekAll(source, queries), /internal/, "still failed inside the gap");
        assert.equal(reads("find").length, 1, "retry suppressed inside the gap");
        recover();
        runtime.clockMs = 5000;
        assert.equal(runtime.seekAll(source, queries).type, "none");
        assert.equal(reads("find").length, 2, "retry allowed after the gap");
        await h.settle();
        assert.equal(runtime.seekAll(source, queries).type, "some");
    });

    test("a batch pinned to content the dataset no longer holds moves the source, and is asked again at the new content", async () => {
        const { R1, runtime, source } = await keyed(new PagedRuntime());
        const queries: DatasetFindQuery[] = [{ prefix: "ka" }, { prefix: "kb" }];
        const held = h.e3.hold(finds("inputs.preview_counts"));
        runtime.seekAll(source, queries);
        await held.holding;
        await h.write(counts, new SortedMap([...KEYED_COUNTS, ["ka0", 9n]], keys));
        const R2 = await hashOf(counts);
        held.release();
        await h.settle();
        assert.equal(runtime.seekAll(source, queries).type, "none", "a 409 is a move, not a failure");
        await h.settle();
        assert.deepEqual(runtime.seekAll(source, queries),
            some([{ found: true, row: 1, count: 4, hash: R2 }, { found: true, row: 5, count: 1, hash: R2 }]));
        assert.deepEqual(reads("find").map((request) => request.query.get("hash")), [R1, R2]);
    });

    test("the rows of several keys are one request whose readers re-fire once — each key's row or absence, and its position — and a search by one of them, or a one-row window at one's row, asks nothing", async () => {
        const { R1, runtime, source } = await keyed(new PagedRuntime());
        const read = tracked(runtime, () => runtime.rowsAll(source, ["kb", "ka2", "jz"]));
        assert.equal(read.value.type, "none", "in flight");
        await h.settle();
        assert.equal(read.fired(), 1, "its readers re-fire once, as the answer lands");
        assert.deepEqual(reads("rows").map((request) => [request.method, request.query.get("hash"), bodyOf(request)]),
            [["POST", R1, { keys: ['"kb"', '"ka2"', '"jz"'] }]]);
        const rows = runtime.rowsAll(source, ["kb", "ka2", "jz"]);
        assert.ok(rows.type === "some");
        assert.ok(rowsEqual(rows.value.map((row) => ({ key: row.key as string, row: row.row as option<bigint>, position: BigInt(row.position) })), [
            { key: "kb", row: some(5n), position: 4n }, { key: "ka2", row: some(3n), position: 2n }, { key: "jz", row: none, position: 1n },
        ]), "`jz` is absent, where it would sort: after `ja`");
        const seek = keyedHandle(runtime).seek;
        assert.ok(seek.type === "some");
        assert.deepEqual(seek.value(variant("key", '"kb"')), some({ found: true, row: 4n, count: 1n }));
        assert.deepEqual(seek.value(variant("key", '"jz"')), some({ found: false, row: 1n, count: 0n }));
        const window = keyedHandle(runtime).page(4n, 1n);
        assert.ok(window.type === "some" && equalFor(Keyed)(window.value, new SortedMap([["kb", 5n]], keys)));
        assert.deepEqual([reads("find").length, reads("page").length, reads("rows").length], [0, 0, 1], "answered from the rows it read");
    });

    test("a key a landed window of the rows holds is answered from it, present or absent, with nothing asked", async () => {
        const { runtime, source } = await keyed(new PagedRuntime());
        keyedHandle(runtime).page(0n, 5n);
        await h.settle();
        const rows = runtime.rowsAll(source, ["ka3", "jz"]);
        assert.ok(rows.type === "some", "answered at once");
        assert.ok(rowsEqual(rows.value.map((row) => ({ key: row.key as string, row: row.row as option<bigint>, position: BigInt(row.position) })),
            [{ key: "ka3", row: some(4n), position: 3n }, { key: "jz", row: none, position: 1n }]));
        assert.equal(reads("rows").length, 0);
    });

    test("a read of rows by key reads a Dict's own rows: an index's, or an Array's, is refused where it is asked", () => {
        const runtime = new PagedRuntime();
        runtime.initialize(newApi().api, h.workspace);
        assert.throws(() => runtime.rowsAll(sourceOf(runtime, QueueWindowType, ordersPath, BY_STATUS), ['"late"']), /a Dict dataset's own rows/);
        assert.throws(() => runtime.rowsAll(sourceOf(runtime, rowsTypeValue, rowsPath), [0n]), /a Dict dataset's own rows/);
        assert.equal(h.requests("rows").length, 0);
    });

    test("a read of rows by key prints each key on its own: a Struct key as East prints it (#1596)", async () => {
        const { runtime } = await keyed(new PagedRuntime());
        // The counts read as rows keyed by a Struct: each key asked as East prints it, whatever e3 makes of it.
        const Key = StructType({ hall: StringType, bin: IntegerType });
        const source: PagedSource = { path: countsPath, selector: NO_INDEX, type: toEastTypeValue(DictType(Key, IntegerType)) };
        const asked: ValueTypeOf<typeof Key>[] = [{ hall: "north", bin: 1n }, { hall: "south", bin: 2n }];
        assert.equal(runtime.rowsAll(source, asked).type, "none", "asked, never thrown");
        await h.settle();
        const printKey = printFor(Key);
        assert.deepEqual(reads("rows").map((request) => bodyOf(request).keys), [asked.map((key) => printKey(key))]);
    });

    test("keys an answer's byte budget did not reach are asked again, until every key is answered", async () => {
        // Machines whose labels are incompressible text, each over a third of e3's 4 MiB budget: an answer reaches two.
        const machines = ex.previewMachinesInput;
        const labels = [1, 2, 3].map((seed) => noise(1_600_000, seed));
        await h.write(machines, new SortedMap(labels.map((label, i) => [`m${i}`, { label }] as const), keys));
        const MachinesType = toEastTypeValue(machines.type);
        const { runtime } = await known(new PagedRuntime(), (r) => handleOf(r, MachinesType, machines.path).revision!());
        const source = sourceOf(runtime, MachinesType, machines.path);
        runtime.rowsAll(source, ["m2", "m0", "m1"]);
        await h.settle();
        assert.deepEqual(reads("rows", "inputs.preview_machines").map((request) => bodyOf(request).keys),
            [['"m2"', '"m0"', '"m1"'], ['"m1"']], "the first answer reached two keys; the next asked the third");
        const rows = runtime.rowsAll(source, ["m2", "m0", "m1"]);
        assert.ok(rows.type === "some");
        assert.deepEqual(rows.value.map((row) => row.position), [2, 0, 1]);
        const machineEqual = equalFor(OptionType(ex.PreviewMachine));
        assert.ok(rows.value.every((row, i) => machineEqual(row.row as option<ValueTypeOf<typeof ex.PreviewMachine>>, some({ label: labels[[2, 0, 1][i]!]! }))));
    });

    test("the entries of several runs are one request whose readers re-fire once, as the pages of those runs give them; a window inside one of its runs asks nothing", async () => {
        const R1 = await hashOf(orders);
        const { runtime, queue, source } = await queued();
        const read = tracked(runtime, () => runtime.runsAll(source, [[1, 2], [6, 3]]));
        assert.equal(read.value.type, "none", "in flight");
        await h.settle();
        assert.equal(read.fired(), 1, "its readers re-fire once, as the answer lands");
        assert.deepEqual(reads("runs", "records.work_orders").map((request) =>
            [request.method, request.query.get("index"), request.query.get("hash"), bodyOf(request)]),
        [["POST", "by_status", R1, { runs: [[1, 2], [6, 3]] }]]);
        const window = runtime.runsAll(source, [[1, 2], [6, 3]]);
        assert.ok(window.type === "some");
        // The same entries as another runtime's pages of those runs.
        const other = (await queued()).queue;
        const first = await h.ready(() => other.page(1n, 2n));
        const second = await h.ready(() => other.page(6n, 3n));
        assert.ok(queueEqual(window.value as ValueTypeOf<typeof QueueWindow>, [...first, ...second]));
        const paged = reads("page", "records.work_orders").length;
        const cut = queue.page(7n, 2n);
        assert.ok(cut.type === "some" && queueEqual(cut.value, second.slice(1, 3)));
        assert.equal(reads("page", "records.work_orders").length, paged, "a window inside one of its runs is answered from it");
        assert.equal(queue.page(2n, 5n).type, "none", "a window across the gap between its runs is fetched");
        assert.equal(reads("page", "records.work_orders").length, paged + 1);
        await h.settle();
    });

    test("entries an answer's bounds did not reach are asked again — the runs less what landed — and the parts joined in order", async () => {
        // Lines of incompressible text, each over a third of e3's 4 MiB page budget: an answer holds two.
        const lines = ex.previewLinesInput;
        const written = Array.from({ length: 6 }, (_, i) => noise(1_600_000, i + 1));
        await h.write(lines, written);
        const LinesType = toEastTypeValue(ArrayType(StringType));
        const { runtime } = await known(new PagedRuntime(), (r) => handleOf(r, LinesType, lines.path).revision!());
        const source = sourceOf(runtime, LinesType, lines.path);
        runtime.runsAll(source, [[0, 2], [3, 3]]);
        await h.settle();
        assert.deepEqual(reads("runs", "inputs.preview_lines").map((request) => bodyOf(request).runs),
            [[[0, 2], [3, 3]], [[3, 3]], [[5, 1]]]);
        const window = runtime.runsAll(source, [[0, 2], [3, 3]]);
        assert.ok(window.type === "some");
        assert.ok(equalFor(ArrayType(StringType))(window.value as string[], [written[0]!, written[1]!, written[3]!, written[4]!, written[5]!]));
    });

    test("a run a landed read of the same rows holds is taken from it and only the rest asked; every run held, nothing is: rows a read brought are never asked again under other runs (#1797)", async () => {
        const { runtime, source } = await queued();
        // A view's read of two runs lands, as a reader of a series index reads its cells.
        runtime.runsAll(source, [[1, 2], [6, 3]]);
        await h.settle();
        assert.equal(runtime.runsAll(source, [[1, 2], [6, 3]]).type, "some");
        // The next view's read holds one of those runs and one more: a change of period's cells, over the same rows and more.
        assert.equal(runtime.runsAll(source, [[1, 2], [10, 2]]).type, "none", "in flight: the run no landed read holds is asked");
        await h.settle();
        assert.deepEqual(reads("runs", "records.work_orders").map((request) => bodyOf(request).runs), [[[1, 2], [6, 3]], [[10, 2]]],
            "only the run no landed read holds");
        const next = runtime.runsAll(source, [[1, 2], [10, 2]]);
        assert.ok(next.type === "some");
        // The same entries as another runtime's pages of those runs, each run in its place.
        const other = (await queued()).queue;
        const page = (offset: bigint, limit: bigint) => h.ready(() => other.page(offset, limit));
        assert.ok(queueEqual(next.value as ValueTypeOf<typeof QueueWindow>, [...await page(1n, 2n), ...await page(10n, 2n)]));
        // Runs inside runs landed reads hold, one of each read: answered at once, kept on its own channel, nothing asked.
        const held = runtime.runsAll(source, [[7, 1], [11, 1]]);
        assert.ok(held.type === "some", "answered at once");
        assert.ok(queueEqual(held.value as ValueTypeOf<typeof QueueWindow>, [...await page(7n, 1n), ...await page(11n, 1n)]));
        assert.equal(runtime.runsAll(source, [[7, 1], [11, 1]]).value, held.value, "kept on its own channel");
        assert.equal(reads("runs", "records.work_orders").length, 2, "nothing asked");
    });

    /** The dispatch queue's rows, as another runtime pages them: what a read of runs holds, each stretch in its place. */
    const pagedQueue = async (offset: bigint, limit: bigint) => {
        const other = (await queued()).queue;
        return h.ready(() => other.page(offset, limit));
    };
    /** Whether a request reads the queue's run of three rows from its third: the days' read, as the tests below name it. */
    const daysRead = (request: E3Request) => request.kind === "runs" && request.dataset === "records.work_orders"
        && JSON.stringify(bodyOf(request).runs) === "[[2,3]]";

    test("a run a landed read holds part of is cut from it, and only the rows it adds are asked: a run a period's tiles widen (#1797)", async () => {
        const { runtime, source } = await queued();
        // The days' read of a run lands.
        runtime.runsAll(source, [[2, 3]]);
        await h.settle();
        assert.equal(runtime.runsAll(source, [[2, 3]]).type, "some");
        // The weeks' read of the same run, widened either side: only the rows it adds are asked.
        assert.equal(runtime.runsAll(source, [[1, 6]]).type, "none");
        await h.settle();
        assert.deepEqual(reads("runs", "records.work_orders").map((request) => bodyOf(request).runs), [[[2, 3]], [[1, 1], [5, 2]]]);
        const widened = runtime.runsAll(source, [[1, 6]]);
        assert.ok(widened.type === "some");
        assert.ok(queueEqual(widened.value as ValueTypeOf<typeof QueueWindow>, await pagedQueue(1n, 6n)), "each stretch in its place");
        assert.equal(reads("runs", "records.work_orders").length, 2, "no row asked twice");
    });

    test("a run a read on its way asks part of waits on that read — never given up, though its own reader has gone — while the rows it adds are asked at once, and lands once both have (#1797)", async () => {
        const { runtime, source } = await queued();
        const held = h.e3.hold(daysRead);
        // The days' read of a run, on its way: its reader reads it under tracking and holds what it read.
        runtime.enableTracking();
        assert.equal(runtime.runsAll(source, [[2, 3]]).type, "none");
        const daysReader = [...runtime.disableTracking().keys()].map((key) => runtime.subscribe(key, () => {}));
        await held.holding;
        // The weeks' read of the same run, widened: it waits on the days' read for the rows that one asks.
        const weeks = tracked(runtime, () => runtime.runsAll(source, [[1, 6]]));
        assert.equal(weeks.value.type, "none");
        // The days' reader moves on; the weeks' read still waits on its read.
        for (const leave of daysReader) leave();
        await h.settle();
        const asked = reads("runs", "records.work_orders");
        assert.deepEqual(asked.map((request) => bodyOf(request).runs), [[[2, 3]], [[1, 1], [5, 2]]], "the rows no read asks, at once");
        assert.equal(asked[0]!.signal.aborted, false, "the read waited on is never given up");
        assert.equal(runtime.runsAll(source, [[1, 6]]).type, "none", "waiting on the read on its way");
        held.release();
        await h.settle();
        assert.ok(weeks.fired() > 0, "its reader runs again as the read it waits on lands");
        const widened = runtime.runsAll(source, [[1, 6]]);
        assert.ok(widened.type === "some");
        assert.ok(queueEqual(widened.value as ValueTypeOf<typeof QueueWindow>, await pagedQueue(1n, 6n)), "each stretch in its place");
        assert.equal(reads("runs", "records.work_orders").length, 2, "no row asked twice");
    });

    test("a read waited on that fails fails the read waiting on it too, until a read after the gap asks for its rows alone again (#1797)", async () => {
        const { runtime } = await known(new TestPagedRuntime(), (r) => handleOf(r, toEastTypeValue(orders.type), ordersPath).revision!());
        const source = sourceOf(runtime, QueueWindowType, ordersPath, BY_STATUS);
        const held = h.e3.hold(daysRead);
        assert.equal(runtime.runsAll(source, [[2, 3]]).type, "none");
        await held.holding;
        assert.equal(runtime.runsAll(source, [[1, 6]]).type, "none");
        await h.settle();
        // The days' read fails on its way.
        const recover = h.e3.fail(daysRead, DOWN);
        held.release();
        await h.settle();
        assert.throws(() => runtime.runsAll(source, [[1, 6]]), /records\.work_orders: internal: the store is down/);
        runtime.clockMs = 500;
        assert.throws(() => runtime.runsAll(source, [[1, 6]]), /internal/, "still failed inside the gap");
        assert.equal(reads("runs", "records.work_orders").length, 2, "nothing asked again inside the gap");
        recover();
        runtime.clockMs = 5000;
        assert.equal(runtime.runsAll(source, [[1, 6]]).type, "none", "asked again after the gap");
        await h.settle();
        assert.deepEqual(reads("runs", "records.work_orders").map((request) => bodyOf(request).runs), [[[2, 3]], [[1, 1], [5, 2]], [[2, 3]]],
            "the failed read's rows alone: the rest landed");
        const widened = runtime.runsAll(source, [[1, 6]]);
        assert.ok(widened.type === "some");
        assert.ok(queueEqual(widened.value as ValueTypeOf<typeof QueueWindow>, await pagedQueue(1n, 6n)), "each stretch in its place");
    });

    test("a run a window on its way holds part of waits on that window, as a window inside it does (#1596), and asks e3 for the rest alone (#1797)", async () => {
        const { runtime, queue, source } = await queued();
        const held = h.e3.hold(pages("records.work_orders"));
        // A window of the queue's rows on its way, as a sheet reads the rows it draws.
        assert.equal(queue.page(2n, 3n).type, "none");
        await held.holding;
        // A read of a run across it and past either end: it waits on the window for the rows that one asks.
        const read = tracked(runtime, () => runtime.runsAll(source, [[1, 6]]));
        assert.equal(read.value.type, "none");
        await h.settle();
        assert.deepEqual(reads("runs", "records.work_orders").map((request) => bodyOf(request).runs), [[[1, 1], [5, 2]]],
            "the rows the window does not ask, at once");
        held.release();
        await h.settle();
        assert.ok(read.fired() > 0, "its reader runs again as the window lands");
        const widened = runtime.runsAll(source, [[1, 6]]);
        assert.ok(widened.type === "some");
        const asked = [reads("page", "records.work_orders").length, reads("runs", "records.work_orders").length];
        assert.ok(queueEqual(widened.value as ValueTypeOf<typeof QueueWindow>, await pagedQueue(1n, 6n)), "each stretch in its place");
        assert.deepEqual(asked, [1, 1], "no row asked twice");
    });

    test("a read waited on that is let go before it lands — no reader waits on either any longer — leaves its rows to be asked again, the rest kept (#1797)", async () => {
        const { runtime, source } = await queued();
        const held = h.e3.hold(daysRead);
        /** One reader's run, as a view's: read under tracking, then subscribed to what it read; what it returns lets it go. */
        const readOnce = (runs: PagedRun[]) => {
            runtime.enableTracking();
            assert.equal(runtime.runsAll(source, runs).type, "none");
            const unsubs = [...runtime.disableTracking().keys()].map((key) => runtime.subscribe(key, () => {}));
            return () => { for (const unsub of unsubs) unsub(); };
        };
        const days = readOnce([[2, 3]]);
        await held.holding;
        const weeks = readOnce([[1, 6]]);
        await h.settle();
        // The view goes from both: nothing waits on the days' read any longer, and it is given up. The rest landed, and stays.
        days();
        weeks();
        await h.settle();
        assert.deepEqual(reads("runs", "records.work_orders").map((request) => [bodyOf(request).runs, request.signal.aborted]),
            [[[[2, 3]], true], [[[1, 1], [5, 2]], false]]);
        held.release();
        // The weeks read again: the rows the read given up asked are asked again, alone.
        assert.equal(runtime.runsAll(source, [[1, 6]]).type, "none");
        await h.settle();
        assert.deepEqual(reads("runs", "records.work_orders").map((request) => bodyOf(request).runs), [[[2, 3]], [[1, 1], [5, 2]], [[2, 3]]]);
        const widened = runtime.runsAll(source, [[1, 6]]);
        assert.ok(widened.type === "some");
        assert.ok(queueEqual(widened.value as ValueTypeOf<typeof QueueWindow>, await pagedQueue(1n, 6n)), "each stretch in its place");
    });

    test("a failed read of rows or of runs throws its reason, and a read after the gap asks again", async () => {
        const { runtime, source } = await keyed(new TestPagedRuntime());
        const recover = h.e3.fail((request) => (request.kind === "rows" || request.kind === "runs") && request.dataset === "inputs.preview_counts", DOWN);
        runtime.rowsAll(source, ["ka1"]);
        runtime.runsAll(source, [[0, 1], [4, 1]]);
        await h.settle();
        assert.throws(() => runtime.rowsAll(source, ["ka1"]), /inputs\.preview_counts: internal: the store is down/);
        assert.throws(() => runtime.runsAll(source, [[0, 1], [4, 1]]), /inputs\.preview_counts: internal: the store is down/);
        runtime.clockMs = 500;
        assert.throws(() => runtime.rowsAll(source, ["ka1"]), /internal/, "still failed inside the gap");
        assert.throws(() => runtime.runsAll(source, [[0, 1], [4, 1]]), /internal/);
        assert.equal(pinsOf().length, 2, "retry suppressed inside the gap");
        recover();
        runtime.clockMs = 5000;
        assert.equal(runtime.rowsAll(source, ["ka1"]).type, "none");
        assert.equal(runtime.runsAll(source, [[0, 1], [4, 1]]).type, "none");
        await h.settle();
        assert.equal(runtime.rowsAll(source, ["ka1"]).type, "some");
        const window = runtime.runsAll(source, [[0, 1], [4, 1]]);
        assert.ok(window.type === "some" && equalFor(Keyed)(window.value as ValueTypeOf<typeof Keyed>, new SortedMap([["ja", 1n], ["kb", 5n]], keys)));
        assert.equal(pinsOf().length, 4);
    });

    test("a read of rows and a read of runs pinned to content the dataset no longer holds move the source, and are asked again at the new content", async () => {
        const { R1, runtime, source } = await keyed(new PagedRuntime());
        const held = h.e3.hold((request) => (request.kind === "rows" || request.kind === "runs") && request.dataset === "inputs.preview_counts");
        runtime.rowsAll(source, ["ka1"]);
        runtime.runsAll(source, [[0, 1], [4, 1]]);
        await held.holding;
        await h.settle();
        assert.equal(held.held, 2);
        await h.write(counts, new SortedMap([["ja", 1n], ["ka1", 7n], ["kb", 5n]], keys));
        const R2 = await hashOf(counts);
        held.release();
        await h.settle();
        assert.equal(runtime.rowsAll(source, ["ka1"]).type, "none", "a 409 is a move, not a failure");
        assert.equal(runtime.runsAll(source, [[0, 1], [2, 1]]).type, "none");
        await h.settle();
        const rows = runtime.rowsAll(source, ["ka1"]);
        assert.ok(rows.type === "some" && rowsEqual(rows.value.map((row) => ({ key: row.key as string, row: row.row as option<bigint>, position: BigInt(row.position) })),
            [{ key: "ka1", row: some(7n), position: 1n }]));
        const window = runtime.runsAll(source, [[0, 1], [2, 1]]);
        assert.ok(window.type === "some" && equalFor(Keyed)(window.value as ValueTypeOf<typeof Keyed>, new SortedMap([["ja", 1n], ["kb", 5n]], keys)));
        assert.deepEqual(pinsOf(), [["rows", R1], ["runs", R1], ["rows", R2], ["runs", R2]]);
    });
});

describe("PagedRuntime — which entries a narrowing's runs hold, kept for each reader (#1349)", () => {
    /** The most answers one narrowing's runs hold once their readers have read them. */
    const CAP = 2 * MAX_WITHIN_KEYS;
    /** A runtime that says how many membership answers it holds, how many it keeps for their readers, and of how many narrowings. */
    class WithinRuntime extends PagedRuntime {
        held(source: PagedSource) { return this.withinHeld(source); }
        narrowings(source: PagedSource) { return this.holding(source).narrowings; }
    }
    /** The dispatch queue's entry keys: a work order's status and due date, beside its key. */
    const EntryKey = StructType({ ik: ex.WorkQueueKey, k: StringType });
    const printEntry = printFor(EntryKey);
    const entryOrder = compareFor(EntryKey);
    /** The late orders: the queue's first five entries, from WO-1008, due 11 Sep, to WO-1017, due 22 Sep. */
    const LATE: readonly PagedRun[] = [[0, 5]];
    const FIRST: ValueTypeOf<typeof EntryKey> = { ik: { status: "late", due: new Date("2026-09-11T00:00:00Z") }, k: "WO-1008" };
    const LAST: ValueTypeOf<typeof EntryKey> = { ik: { status: "late", due: new Date("2026-09-22T00:00:00Z") }, k: "WO-1017" };
    /** How many entry keys each reader asks of: one batch of two requests, ten thousand keys and three. */
    const READ = 13_000;
    /** What four readers' keys pass the cap by: the answers that go once all four have read theirs. */
    const OVER = 4 * READ - CAP;
    /**
     * Reader `r`: its entry keys, printed — late keys due two minutes apart from
     * 8 Sep, across the late orders' span and past either end of it, each
     * reader's its own — and whether the late orders' run holds each.
     */
    const readerOf = (r: number) => {
        const entries = Array.from({ length: READ }, (_, n): ValueTypeOf<typeof EntryKey> => ({
            ik: { status: "late", due: new Date(Date.UTC(2026, 8, 8) + (2 * n + r) * 60_000) }, k: `R${r}-${n}`,
        }));
        return { keys: entries.map((entry) => printEntry(entry)), within: entries.map((entry) => entryOrder(entry, FIRST) >= 0 && entryOrder(entry, LAST) <= 0) };
    };
    /** The membership reads of the work orders asked so far. */
    const asked = () => h.requests("within", "records.work_orders");
    /** The keys a membership read asked of, from its body. */
    const keysOf = (request: E3Request) => (JSON.parse(new TextDecoder().decode(request.body)) as { keys: string[] }).keys;
    /** Four readers whose batches have landed: each reader's keys asked in one batch, every answer kept for its reader. */
    const landed = async () => {
        const R1 = await hashOf(orders);
        const read = await known(new WithinRuntime(), (r) => handleOf(r, toEastTypeValue(orders.type), ordersPath).revision!());
        const source = read.runtime.sourceOf(handleOf(read.runtime, QueueWindowType, ordersPath, "pinned", BY_STATUS).id);
        assert.ok(source !== undefined, "the runtime serves the handle it built");
        const readers = [0, 1, 2, 3].map(readerOf);
        for (const reader of readers) assert.equal(read.runtime.withinAll(source, LATE, reader.keys).type, "none");
        await h.settle();
        return { R1, ...read, source, readers };
    };

    test("four readers of 13,000 entry keys each read theirs after one batch apiece: past the cap what lands is kept until its reader reads it, and then the least recently read go", async () => {
        const { R1, runtime, source, readers } = await landed();
        assert.ok(asked().every((request) => request.query.get("hash") === R1), "pinned to the revision");
        assert.deepEqual(asked().map((request) => keysOf(request).length).sort((a, b) => a - b),
            [READ - 10_000, READ - 10_000, READ - 10_000, READ - 10_000, 10_000, 10_000, 10_000, 10_000], "each reader's batch is two requests");
        assert.deepEqual(runtime.held(source), { answers: 4 * READ, kept: 4 * READ, batches: 4 }, "past the cap, every answer is kept for the reader still to read it");
        for (const reader of readers) assert.deepEqual(runtime.withinAll(source, LATE, reader.keys), some(reader.within));
        assert.deepEqual(runtime.held(source), { answers: CAP, kept: 0, batches: 0 }, "read, the least recently read go, down to the cap, and no batch keeps any");
        await h.settle();
        assert.equal(asked().length, 8, "one batch a reader: no reader's landing undid another's");
    });

    test("a reader whose answers went since it read them asks again for exactly those, in one batch, and converges", async () => {
        const { runtime, source, readers } = await landed();
        for (const reader of readers) runtime.withinAll(source, LATE, reader.keys);
        const first = readers[0]!;
        const before = asked().length;
        assert.equal(runtime.withinAll(source, LATE, first.keys).type, "none", "the first reader read first: its answers went first");
        await h.settle();
        assert.deepEqual(asked().slice(before).map(keysOf), [first.keys.slice(0, 10_000), first.keys.slice(10_000, OVER)],
            "exactly the answers that went: the first it read");
        assert.deepEqual(runtime.withinAll(source, LATE, first.keys), some(first.within));
        assert.deepEqual(runtime.withinAll(source, LATE, first.keys), some(first.within), "read again, it holds them");
        await h.settle();
        assert.equal(asked().length, before + 2, "one batch, and no request since");
        assert.deepEqual(runtime.held(source), { answers: CAP, kept: 0, batches: 0 });
    });

    test("a batch in flight when the revision moves is dropped with what it kept: the next revision holds only its own answers, within the cap and what its batches keep", async () => {
        const { R1, runtime, source, clock, readers } = await landed();
        for (const reader of readers) runtime.withinAll(source, LATE, reader.keys);
        const first = readers[0]!;
        // The first reader asks again for the answers that went, its batch keeping the ones it holds; e3's answer is
        // held on its way back.
        const answers = h.e3.holdAnswers((request) => request.kind === "within");
        assert.equal(runtime.withinAll(source, LATE, first.keys).type, "none");
        await answers.holding;
        assert.deepEqual(runtime.held(source), { answers: CAP, kept: READ - OVER, batches: 1 }, "its batch keeps the answers it holds");
        // Another session changes an order: the work orders move.
        const stored = await h.read(orders);
        await h.patch(orders, new SortedMap([...stored].map(([id, order]) => [id, id === "WO-1001" ? { ...order, crew: "Mech B" } : order] as const), keys));
        const R2 = await hashOf(orders);
        await poll(clock);
        assert.deepEqual(runtime.held(source), { answers: 0, kept: 0, batches: 0 }, "the move drops the answers, and what the batch kept");
        answers.release();
        await h.settle();
        assert.deepEqual(runtime.held(source), { answers: 0, kept: 0, batches: 0 }, "the old revision's answer, landing late, is dropped");
        // At the new revision the reader asks again of every key, in one batch, kept until it reads them.
        assert.equal(runtime.withinAll(source, LATE, first.keys).type, "none");
        await h.settle();
        assert.deepEqual(runtime.held(source), { answers: READ, kept: READ, batches: 1 });
        assert.deepEqual(runtime.withinAll(source, LATE, first.keys), some(first.within));
        assert.deepEqual(runtime.held(source), { answers: READ, kept: 0, batches: 0 });
        assert.deepEqual(asked().map((request) => request.query.get("hash")), [...Array.from({ length: 10 }, () => R1), R2, R2],
            "four batches and the dropped one at the old revision — its second request refused there — and one at the new");
    });

    test("the answers a revision holds stay within the cap as the viewer tries narrowing after narrowing, the least recently read narrowing's going first", async () => {
        const R1 = await hashOf(orders);
        const { runtime } = await known(new WithinRuntime(), (r) => handleOf(r, toEastTypeValue(orders.type), ordersPath).revision!());
        const source = runtime.sourceOf(handleOf(runtime, QueueWindowType, ordersPath, "pinned", BY_STATUS).id);
        assert.ok(source !== undefined, "the runtime serves the handle it built");
        // Five narrowings of the queue, each its own runs — the late orders, the open, the planned, and two spans of
        // them — and under each, the lens asks which of the rows it draws the narrowing holds: as many as one read asks.
        const narrowings: readonly (readonly PagedRun[])[] = [[[0, 5]], [[5, 7]], [[12, 6]], [[0, 12]], [[5, 13]]];
        const keysOf = (n: number) => Array.from({ length: MAX_WITHIN_KEYS }, (_, i) =>
            printEntry({ ik: { status: "late", due: new Date(Date.UTC(2026, 8, 8) + i * 60_000) }, k: `N${n}-${i}` }));
        for (const [n, runs] of narrowings.entries()) {
            const keys = keysOf(n);
            assert.equal(runtime.withinAll(source, runs, keys).type, "none", `narrowing ${n} is asked`);
            await h.settle();
            assert.equal(runtime.withinAll(source, runs, keys).type, "some", `narrowing ${n}'s answers have landed, and are read`);
        }
        assert.ok(asked().every((request) => request.query.get("hash") === R1), "pinned to the revision");
        const { answers, kept, batches } = runtime.held(source);
        assert.ok(answers <= CAP && kept === 0 && batches === 0,
            `the revision holds ${answers} membership answers (${kept} kept for a reader, by ${batches} batches) of ${runtime.narrowings(source)} narrowings, past the ${CAP} its answers keep to`);
        // The narrowing read last holds every answer it read: read again, nothing is asked.
        const before = asked().length;
        assert.equal(runtime.withinAll(source, narrowings[4]!, keysOf(4)).type, "some");
        assert.equal(asked().length, before, "the narrowing read last still holds its answers");
    });

    test("a view check of more entries than the revision holds answers to finishes, each part kept by its reader as it lands and asked once (#1596)", async () => {
        const { runtime } = await known(new WithinRuntime(), (r) => handleOf(r, toEastTypeValue(orders.type), ordersPath).revision!());
        const source = runtime.sourceOf(handleOf(runtime, QueueWindowType, ordersPath, "pinned", BY_STATUS).id);
        assert.ok(source !== undefined, "the runtime serves the handle it built");
        // A record Slice's windows over the queue, as its binding's batches read them: the late orders' run, each entry
        // asked by its key as the binding prints it.
        const slice = new RecordSliceSource<never>({
            page: () => none, total: () => none, seek: () => some({ found: true, row: 0n, count: 5n }),
            revision: () => runtime.revisionOf(source),
            withinAll: (_index, runs, entries) => {
                const within = runtime.withinAll(source, runs.map((run) => [Number(run.row), Number(run.count)] as const), entries.map((entry) => entry.ik));
                return within.type === "none" ? none : some([...within.value]);
            },
        });
        const late: RecordSlicePlan = { index: "by_status", queries: [variant("fields", { values: ['"late"'], prefix: none })] };
        // A Save's 45,000 entries: past the answers the revision holds over every narrowing.
        const entries = Array.from({ length: CAP + 5_000 }, (_, n): ValueTypeOf<typeof EntryKey> => ({
            ik: { status: "late", due: new Date(Date.UTC(2026, 8, 8) + n * 60_000) }, k: `S-${n}`,
        }));
        const asking = entries.map((entry) => ({ ik: printEntry(entry), key: entry.k }));
        // e3's answers arrive one at a time, and each pass reads what has landed, as a Save's evaluation does.
        const answers = h.e3.holdAnswers((request) => request.kind === "within");
        let read = slice.within(late, asking);
        await answers.holding;
        for (let pass = 0; read.type === "none" && pass < 12; pass++) {
            answers.releaseOne();
            await h.settle();
            read = slice.within(late, asking);
        }
        answers.release();
        await h.settle();
        assert.deepEqual(read, some(entries.map((entry) => entryOrder(entry, FIRST) >= 0 && entryOrder(entry, LAST) <= 0)), "it finishes, each entry answered");
        assert.equal(asked().length, 5, "a request a part, each asked once");
    });
});

describe("PagedRuntime — where a narrowing's rows sit, kept for as many narrowings as the revision keeps (#1349)", () => {
    /** A runtime that says what it holds of a dataset, its placements among it. */
    class PlacingRuntime extends PagedRuntime {
        held(source: PagedSource) { return this.holding(source); }
    }
    /** How many narrowings the viewer tries: more than twice the placements a revision keeps. */
    const NARROWINGS = 40;
    /** The dispatch queue's eighteen entries narrowed run by run: a run of one, two or three of them from each place one can start. */
    const narrowings: readonly (readonly PagedRun[])[] = (() => {
        const made: PagedRun[][] = [];
        for (let length = 1; made.length < NARROWINGS; length++) {
            for (let row = 0; row + length <= 18 && made.length < NARROWINGS; row++) made.push([[row, length]]);
        }
        return made;
    })();
    /** The placements of the work orders asked so far. */
    const placed = () => h.requests("place", "records.work_orders");

    test("a viewer trying narrowing after narrowing leaves no more placements than the revision keeps, the least recently read going first", async () => {
        const R1 = await hashOf(orders);
        const { runtime } = await known(new PlacingRuntime(), (r) => handleOf(r, toEastTypeValue(orders.type), ordersPath).revision!());
        const source = runtime.sourceOf(handleOf(runtime, QueueWindowType, ordersPath, "pinned", BY_STATUS).id);
        assert.ok(source !== undefined, "the runtime serves the handle it built");
        let leave: (() => void) | undefined;
        for (const runs of narrowings) {
            // The lens reads the new narrowing's placement under tracking and subscribes to what it read, then lets
            // the last narrowing's go, as a view moving to a new chip does.
            runtime.enableTracking();
            assert.equal(runtime.placeAll(source, runs).type, "none", "a new narrowing is placed");
            const unsubs = [...runtime.disableTracking().keys()].map((key) => runtime.subscribe(key, () => {}));
            leave?.();
            leave = () => { for (const unsub of unsubs) unsub(); };
            const placement = await h.ready(() => runtime.placeAll(source, runs));
            assert.ok(placement.complete && placement.placed === runs[0]![1], "each narrowing's placement lands whole");
        }
        assert.ok(placed().every((request) => request.query.get("hash") === R1), "pinned to the revision");
        const { placements, channels } = runtime.held(source);
        assert.ok(placements <= MAX_HELD_PLACEMENTS,
            `after ${NARROWINGS} narrowings the revision holds ${placements} placements, past the ${MAX_HELD_PLACEMENTS} it keeps (${channels} channels)`);
        // The narrowing the lens reads now holds its placement: read again, nothing is asked. The first went, and is asked again.
        const before = placed().length;
        assert.equal(runtime.placeAll(source, narrowings.at(-1)!).type, "some");
        assert.equal(placed().length, before, "the narrowing read last still holds its placement");
        assert.equal(runtime.placeAll(source, narrowings[0]!).type, "none", "the least recently read went, and is placed again");
        await h.settle();
        assert.equal(placed().length, before + 1);
        leave?.();
    });
});

describe("PagedRuntime — what a revision keeps of the searches batches answer (#1351)", () => {
    /** A runtime that says what it holds: its channels and the versions it keeps of them, and its longest channel key. */
    class HoldingRuntime extends PagedRuntime {
        held(source: PagedSource) { return this.holding(source); }
    }
    /** The jobs, and their series index: each job filed once by the press it is on, at the level its length fits (#1433). */
    const jobs = ex.indexedJobs;
    const JobsType = toEastTypeValue(jobs.type);
    const SERIES: PagedSelector = { index: "jobs_by_press_week", join: false };
    const SeriesWindowType = toEastTypeValue(indexWindowType(StringType, ex.indexedJobs.indexes.jobs_by_press_week.keyType, ex.IndexedJob, ex.IndexedJob));
    const printTile = printFor(DateTimeType);
    const printPress = printFor(OptionType(StringType));
    /** How many blocks the reader walks down: more than the windows the runtime retains. */
    const BLOCKS = MAX_RETAINED_WINDOWS + 6;
    /** A runtime whose jobs have looked their revision up, the source of their series index, and of their own rows. */
    const seriesOf = async () => {
        const read = await known(new HoldingRuntime(), (r) => handleOf(r, JobsType, jobs.path).revision!());
        const series = read.runtime.sourceOf(handleOf(read.runtime, SeriesWindowType, jobs.path, "pinned", SERIES).id);
        const own = read.runtime.sourceOf(handleOf(read.runtime, JobsType, jobs.path).id);
        assert.ok(series !== undefined && own !== undefined, "the runtime serves the handles it built");
        return { ...read, series, own };
    };
    const printLevel = printFor(RecordLevelType);
    /** The index's runs over the fifteen weeks from Monday 5 October 2026, a level each, as the Plan's cells reader reads them (`levelRuns`, #1433). */
    const RUNS = levelRuns("week", new Date(Date.UTC(2026, 9, 5)), new Date(Date.UTC(2026, 9, 5) + 15 * 7 * 86_400_000));
    /** One block's searches a run: its 50 presses'. */
    const BLOCK_SEARCHES = 50 * RUNS.length;
    /**
     * One block's cell searches, as the Plan's cells reader plans them (`levelCellQueries`): 50 presses × the index's
     * levels, a range a press a level, `[press, level, from]` to `[press, level, to]`.
     */
    const blockQueries = (block: number): DatasetFindQuery[] => {
        const queries: DatasetFindQuery[] = [];
        for (const run of RUNS) {
            const level = printLevel(variant(run.level, null));
            for (let press = 0; press < 50; press++) {
                const key = printPress(some(`P-${String(block * 50 + press).padStart(6, "0")}`));
                queries.push({ from: [key, level, printTile(run.from)], to: [key, level, printTile(run.to)] });
            }
        }
        return queries;
    };
    /** The reader walks down a paged resource kind a block at a time, reading each block's searches until they land and never asking a block again. */
    const walk = async (runtime: PagedRuntime, source: PagedSource) => {
        for (let block = 0; block < BLOCKS; block++) {
            const answers = await h.ready(() => runtime.seekAll(source, blockQueries(block)));
            assert.equal(answers.length, BLOCK_SEARCHES, `block ${block}'s searches are answered`);
        }
        assert.equal(h.requests("find", "records.indexed_jobs").length, BLOCKS, "a block's searches are one request");
    };

    test("a revision's batched searches are let go as their reader moves on, each batch's channel named by what it asks, never by its text", async () => {
        const { runtime, series } = await seriesOf();
        await walk(runtime, series);
        const { channels, versions, longestKey, searches } = runtime.held(series);
        assert.ok(channels <= MAX_RETAINED_WINDOWS && versions <= MAX_RETAINED_WINDOWS + 1,
            `after the reader moved on from ${BLOCKS - 1} blocks (${BLOCKS * BLOCK_SEARCHES} searches landed) the runtime holds ${channels} channels, `
            + `and ${versions} versions of channels`);
        assert.ok(longestKey < 256, `a batch's channel is named by its searches, not their text: its key is ${longestKey} characters`);
        assert.equal(searches, MAX_LANDED_SEARCHES, "the revision holds the last searches' bounds apart from a channel, as many as the record Slice keeps");
        // The last block, read again, is answered from its batch's channel; the first, gone with its channel, is asked again.
        assert.equal(runtime.seekAll(series, blockQueries(BLOCKS - 1)).type, "some");
        assert.equal(runtime.seekAll(series, blockQueries(0)).type, "none");
        await h.settle();
        assert.equal(h.requests("find", "records.indexed_jobs").length, BLOCKS + 1);
    });

    test("a batch's answers serve a later search of them, and a later batch, with nothing asked; past what the revision holds, a search is asked again", async () => {
        const { runtime, series } = await seriesOf();
        const block = blockQueries(0);
        await h.ready(() => runtime.seekAll(series, block));
        // A single search of one, and a batch of some in another order: answered from what the first batch answered.
        const seek = handleOf(runtime, SeriesWindowType, jobs.path, "pinned", SERIES).seek;
        const query = block[3]!;
        assert.ok(seek.type === "some" && "from" in query && query.from !== undefined && query.to !== undefined);
        assert.equal(seek.value(variant("range", { from: query.from, to: query.to })).type, "some", "a single search the batch answered");
        assert.equal(runtime.seekAll(series, [block[7]!, block[3]!]).type, "some", "a batch of searches it answered");
        assert.equal(h.requests("find", "records.indexed_jobs").length, 1, "nothing asked");
    });

    test("a read of a window not yet landed, and of rows by key, looks at the landed windows of its rows alone — never every channel of the revision", async () => {
        const { runtime, series, own } = await seriesOf();
        await walk(runtime, series);
        let looked = 0;
        setPagedRuntimeProbe({ looked: () => { looked += 1; } });
        try {
            // The Backlog pages the jobs' own rows, and the Plan reads a link's events by key: each is answered from a
            // landed window that holds it, when one does.
            assert.equal(handleOf(runtime, JobsType, jobs.path).page(0n, 4n).type, "none", "no window holds it: it is asked");
            const page = looked;
            looked = 0;
            assert.equal(runtime.rowsAll(own, ["carry", "month", "late", "nope"]).type, "none", "no window holds them: they are asked");
            assert.ok(page <= MAX_RETAINED_WINDOWS && looked <= 4 * MAX_RETAINED_WINDOWS,
                `one page not yet landed looks at ${page} channels, and a read of 4 rows by key at ${looked}`);
        } finally {
            setPagedRuntimeProbe(undefined);
        }
        await h.settle();
    });
});

describe("PagedRuntime — a batch of more searches than one request asks (#1838)", () => {
    // A hosted e3 cuts a request off at its time limit, and keeps nothing of it: a batch of searches too large to answer
    // cold within it is asked in parts, a part cut off is halved, and the source learns how much a request may ask.
    /** e3's answer to a request its host's time limit cut off. */
    const TIMED_OUT = { status: 503, type: "timed_out", message: "the request ran past the host's time limit" } as const;
    /** A gateway's answer to a request it gave up waiting on: a 504, whose code is not e3's. */
    const GATEWAY = { status: 504, type: "gateway_timeout", message: "the gateway gave up waiting" } as const;
    /** A 503 that is no timeout: an upstream not ready yet, which a retry of the same request may find ready. */
    const UNAVAILABLE = { status: 503, type: "service_unavailable", message: "the store is starting" } as const;
    /** How many keys the counts hold here: `k00000` to `k04095`, each at its own row. */
    const ROWS = 4_096;
    const literal = printFor(StringType);
    const keyAt = (n: number) => `k${String(n).padStart(5, "0")}`;
    /** Searches of `count` keys from the `from`th, each found at its own row. */
    const searchesOf = (count: number, from = 0): DatasetFindQuery[] =>
        Array.from({ length: count }, (_, n) => ({ key: literal(keyAt(from + n)) }));
    /** What those searches answer at revision `R`, in order. */
    const answersOf = (count: number, from: number, R: string) =>
        Array.from({ length: count }, (_, n) => ({ found: true, row: from + n, count: 1, hash: R }));
    /** The searches of the counts asked so far, a request each. */
    const asked = () => h.requests("find", "inputs.preview_counts");
    /** How many searches each request asked, in order. */
    const sizes = () => asked().map((request) => request.searches.length);
    /** Whether a request asks the search of the `n`th key. */
    const asks = (n: number) => (request: E3Request) => finds("inputs.preview_counts")(request)
        && request.searches.some((search) => "key" in search && search.key === literal(keyAt(n)));
    /** A runtime that waits no gap before it asks one search again alone, and says each gap it would have waited. */
    class GapRuntime extends TestPagedRuntime {
        readonly gaps: number[] = [];
        protected override wait(ms: number): Promise<void> {
            this.gaps.push(ms);
            return Promise.resolve();
        }
    }
    /**
     * A runtime whose counts, keyed `k00000` to `k04095`, it has looked the revision of up, over e3's paging API —
     * the client's retry policy `retry` where given — the counts' source, and the API installed.
     */
    const counted = async <R extends PagedRuntime>(runtime: R, retry?: RetryOptions) => {
        await h.write(counts, new SortedMap(Array.from({ length: ROWS }, (_, n) => [keyAt(n), BigInt(n)] as const), keys));
        const R1 = await hashOf(counts);
        const { cache } = h.cache();
        const api = createDefaultPagedApi(h.e3.apiUrl, h.e3.repo, retry === undefined ? h.options : () => ({ ...h.options(), retry }), cache);
        runtime.initialize(api, h.workspace);
        handleOf(runtime, KeyedType, countsPath).revision!();
        await h.settle();
        const source = runtime.sourceOf(handleOf(runtime, KeyedType, countsPath).id);
        assert.ok(source !== undefined, "the runtime serves the handle it built");
        return { R1, runtime, source, api };
    };
    /** One reader's run, as a view's: read under tracking, then subscribed to what it read; how often it has heard since, and what lets it go. */
    const readOnce = <T>(runtime: PagedRuntime, read: () => T) => {
        runtime.enableTracking();
        const value = read();
        let heard = 0;
        const unsubs = [...runtime.disableTracking().keys()].map((key) => runtime.subscribe(key, () => { heard += 1; }));
        return { value, heard: () => heard, leave: () => { for (const unsub of unsubs) unsub(); } };
    };

    test("a batch of as many searches as one request asks is one request: the request the client makes of them, as the runtime always sent it", async () => {
        const { R1, runtime, source } = await counted(new PagedRuntime());
        const queries = searchesOf(BATCH_BOUND);
        assert.equal(runtime.seekAll(source, queries).type, "none");
        await h.settle();
        assert.equal(asked().length, 1, "one request");
        // What the runtime sent before #1838, for a batch of any size: the client's request of every search it does not
        // hold, pinned, under the options the runtime is given. Made here, through the same fetch, it is logged beside it.
        await datasetFindKeys(h.e3.apiUrl, h.e3.repo, h.workspace, countsPath, { queries, hash: R1 }, h.options());
        const [sent, client] = asked();
        assert.deepEqual([sent!.method, sent!.path, [...sent!.query], sent!.body], [client!.method, client!.path, [...client!.query], client!.body],
            "the same method, path, query and body, byte for byte");
        assert.deepEqual(runtime.seekAll(source, queries), some(answersOf(BATCH_BOUND, 0, R1)));
    });

    test("a batch of twice as many and one is three near-equal requests in the order asked, never more than two in flight, its readers told once, as the last lands, every answer in its place", async () => {
        const { R1, runtime, source } = await counted(new PagedRuntime());
        const count = 2 * BATCH_BOUND + 1;
        const queries = searchesOf(count);
        const held = h.e3.hold(finds("inputs.preview_counts"));
        const reader = readOnce(runtime, () => runtime.seekAll(source, queries));
        assert.equal(reader.value.type, "none");
        await held.holding;
        await h.settle();
        assert.deepEqual([held.held, asked().length], [BATCH_IN_FLIGHT, 2], "two in flight, the third waiting");
        held.releaseOne();
        await h.settle();
        assert.deepEqual([held.held, asked().length], [BATCH_IN_FLIGHT, 3], "the third asked as the first lands");
        assert.equal(reader.heard(), 0, "no reader is told of a part");
        assert.equal(runtime.seekAll(source, queries).type, "none", "nor reads one");
        held.release();
        await h.settle();
        assert.equal(reader.heard(), 1, "told once, as the last part lands");
        assert.deepEqual(sizes(), [342, 342, 341], "near-equal");
        assert.deepEqual(asked().flatMap((request) => request.searches), queries, "in the order asked, each once");
        assert.ok(asked().every((request) => request.method === "POST" && request.query.get("hash") === R1), "each pinned to the revision");
        assert.deepEqual(runtime.seekAll(source, queries), some(answersOf(count, 0, R1)));
        reader.leave();
    });

    test("a part the host's time limit cuts off is halved at once, its halves asked before the parts after it, and the parts still to ask are split to the bound it taught, never cut off each for itself; no search answered is asked again; the source's next batch starts from that bound", async () => {
        const { R1, runtime, source } = await counted(new PagedRuntime());
        const answers = h.e3.answers(finds("inputs.preview_counts"));
        h.e3.fail((request) => finds("inputs.preview_counts")(request) && request.searches.length > 200, TIMED_OUT);
        const count = 2 * BATCH_BOUND + 1;
        const queries = searchesOf(count);
        runtime.seekAll(source, queries);
        await h.settle();
        assert.deepEqual(runtime.seekAll(source, queries), some(answersOf(count, 0, R1)));
        assert.deepEqual(sizes(), [342, 342, 171, 171, 171, 171, 171, 170],
            "the first two parts cut off and halved, their halves asked before the third, which the first timeout split to 171 before it was sent");
        assert.deepEqual(answers.filter((answer) => answer.status === 503).map((answer) => answer.request.searches.length), [342, 342],
            "only the parts in flight as the first timeout came back are cut off, each once: the client never asked one again");
        const answered = answers.filter((answer) => answer.status === 200).flatMap((answer) => answer.request.searches);
        assert.equal(answered.length, count, "every search answered once");
        assert.equal(new Set(answered.map((search) => ("key" in search ? search.key : ""))).size, count, "none answered is asked again");
        // Half a part cut off: 171. The next batch of the source asks no more than that a request.
        const next = searchesOf(400, 2_000);
        runtime.seekAll(source, next);
        await h.settle();
        assert.deepEqual(sizes().slice(8), [134, 133, 133], "400 searches at 171 a request at most");
        assert.deepEqual(runtime.seekAll(source, next), some(answersOf(400, 2_000, R1)));
    });

    test("the source's bound drops no lower than 64: a part of 64 cut off is still halved, but the next batch asks 64 a request", async () => {
        const { R1, runtime, source } = await counted(new PagedRuntime());
        const recover = h.e3.fail((request) => finds("inputs.preview_counts")(request) && request.searches.length > 32, TIMED_OUT);
        const first = searchesOf(128);
        runtime.seekAll(source, first);
        await h.settle();
        assert.deepEqual(sizes(), [128, 64, 64, 32, 32, 32, 32], "halved on below the floor within the batch");
        assert.deepEqual(runtime.seekAll(source, first), some(answersOf(128, 0, R1)));
        recover();
        const next = searchesOf(200, 1_000);
        runtime.seekAll(source, next);
        await h.settle();
        assert.deepEqual(sizes().slice(7), [50, 50, 50, 50], "200 searches at 64 a request at most: never 32");
        assert.deepEqual(runtime.seekAll(source, next), some(answersOf(200, 1_000, R1)));
    });

    test("what a source learned stays with its host: the same adapter installed again keeps it, and another starts the next batch at 512 again", async () => {
        const { R1, runtime, source, api } = await counted(new PagedRuntime());
        const recover = h.e3.fail((request) => finds("inputs.preview_counts")(request) && request.searches.length > 200, TIMED_OUT);
        const first = searchesOf(2 * BATCH_BOUND + 1);
        runtime.seekAll(source, first);
        await h.settle();
        assert.deepEqual(runtime.seekAll(source, first), some(answersOf(2 * BATCH_BOUND + 1, 0, R1)), "the source learned 171");
        recover();
        // A provider mounting again installs the same adapter: what the source learned stands.
        runtime.initialize(api, h.workspace);
        let sent = asked().length;
        const again = searchesOf(400, 2_000);
        runtime.seekAll(source, again);
        await h.settle();
        assert.deepEqual(sizes().slice(sent), [134, 133, 133], "400 searches at 171 a request at most");
        // Another adapter installed, as for another server: the runtime starts from nothing, the bound learned too.
        const { cache } = h.cache();
        runtime.initialize(createDefaultPagedApi(h.e3.apiUrl, h.e3.repo, h.options, cache), h.workspace);
        handleOf(runtime, KeyedType, countsPath).revision!();
        await h.settle();
        sent = asked().length;
        const next = searchesOf(400, 3_000);
        runtime.seekAll(source, next);
        await h.settle();
        assert.deepEqual(sizes().slice(sent), [400], "one request: the bound the other adapter's host taught is not this one's");
        assert.deepEqual(runtime.seekAll(source, next), some(answersOf(400, 3_000, R1)));
    });

    test("a batch already running sends no part larger than the bound another batch of its source taught meanwhile", async () => {
        const { R1, runtime, source } = await counted(new PagedRuntime());
        const later = 4 * BATCH_BOUND;
        /** Whether a request asks the second batch's searches: from the `later`th key on. */
        const ofSecond = (request: E3Request) => finds("inputs.preview_counts")(request)
            && request.searches.every((search) => "key" in search && search.key >= literal(keyAt(later)));
        // The first batch: four parts of 512, the two in flight held on their way to e3.
        const first = searchesOf(later);
        const held = h.e3.hold((request) => finds("inputs.preview_counts")(request) && !ofSecond(request));
        runtime.seekAll(source, first);
        await held.holding;
        await h.settle();
        assert.deepEqual(sizes(), [BATCH_BOUND, BATCH_BOUND]);
        // A second batch of the source meanwhile, whose parts of 512 are cut off: the source learns 256.
        h.e3.fail((request) => ofSecond(request) && request.searches.length > 256, TIMED_OUT);
        const second = searchesOf(2 * BATCH_BOUND, later);
        runtime.seekAll(source, second);
        await h.settle();
        assert.deepEqual(runtime.seekAll(source, second), some(answersOf(2 * BATCH_BOUND, later, R1)));
        // The first batch's parts in flight answer: those it sends after hold no more than the bound the second taught.
        held.release();
        await h.settle();
        assert.deepEqual(runtime.seekAll(source, first), some(answersOf(later, 0, R1)));
        assert.deepEqual(asked().filter((request) => !ofSecond(request)).map((request) => request.searches.length),
            [512, 512, 256, 256, 256, 256], "its two parts still to ask, each split to 256 before it was sent");
    });

    test("a 504 is a timeout whatever its code: the client hands it back at once, and its part is halved", async () => {
        const { R1, runtime, source } = await counted(new PagedRuntime());
        h.e3.fail((request) => finds("inputs.preview_counts")(request) && request.searches.length > 50, GATEWAY);
        const queries = searchesOf(100);
        runtime.seekAll(source, queries);
        await h.settle();
        assert.deepEqual(sizes(), [100, 50, 50], "asked once whole, then in halves");
        assert.deepEqual(runtime.seekAll(source, queries), some(answersOf(100, 0, R1)));
    });

    test("a 503 that is no timeout is given every attempt the client gives any read, and then fails the batch, never halved; a read after the gap asks again", async () => {
        // The client's own backoff, at no delay: its attempts are what count.
        const { R1, runtime, source } = await counted(new TestPagedRuntime(), { baseDelayMs: 0, maxDelayMs: 0 });
        const recover = h.e3.fail(finds("inputs.preview_counts"), UNAVAILABLE);
        const queries = searchesOf(100);
        runtime.seekAll(source, queries);
        await h.settle();
        assert.throws(() => runtime.seekAll(source, queries), /inputs\.preview_counts: service_unavailable: the store is starting/);
        const batch = asked().length;
        assert.deepEqual(sizes(), Array.from({ length: batch }, () => 100), "the same request every attempt: never halved");
        // A single search's policy is the client's, as it always was: the batch is asked no fewer times.
        const seek = handleOf(runtime, KeyedType, countsPath).seek;
        assert.ok(seek.type === "some");
        seek.value(variant("prefix", "k0"));
        await h.settle();
        assert.equal(asked().length - batch, batch, "as many attempts as a single search's");
        assert.equal(batch, 4, "the client's four");
        recover();
        runtime.clockMs = 5_000;
        assert.equal(runtime.seekAll(source, queries).type, "none", "asked again after the gap");
        await h.settle();
        assert.deepEqual(runtime.seekAll(source, queries), some(answersOf(100, 0, R1)));
    });

    test("one search the host's time limit cuts off alone is asked again after 2 s, then 4 s, and the third time fails the batch in words naming its path; a read after the gap asks it alone", async () => {
        const { R1, runtime, source } = await counted(new GapRuntime());
        const recover = h.e3.fail(asks(3), TIMED_OUT);
        const queries = searchesOf(4);
        runtime.seekAll(source, queries);
        await h.settle();
        assert.deepEqual(runtime.gaps, [...LONE_GAPS_MS], "after 2 s, then 4 s");
        assert.deepEqual(sizes(), [4, 2, 2, 1, 1, 1, 1], "halved down to the one search, then it three times");
        assert.throws(() => runtime.seekAll(source, queries),
            /: Data\.bindPaged: inputs\.preview_counts: timed_out: key search 4 of 4 timed out 3 times, asked alone: the server could not answer it within its time limit\. It is asked again after the retry gap, or at Retry\.$/);
        recover();
        runtime.clockMs = 5_000;
        assert.equal(runtime.seekAll(source, queries).type, "none", "asked again after the gap");
        await h.settle();
        assert.deepEqual(asked().at(-1)!.searches, [queries[3]], "the search still missing alone: the three answered are kept");
        assert.deepEqual(runtime.seekAll(source, queries), some(answersOf(4, 0, R1)));
    });

    test("a launch the host has timed out eight times fails, sending no more, and keeps what was answered: the next asks only the rest", async () => {
        const { R1, runtime, source } = await counted(new GapRuntime());
        const answers = h.e3.answers(finds("inputs.preview_counts"));
        // Fifteen parts would time out before every search is answered: 64, its two halves, their four, and their eight.
        const recover = h.e3.fail((request) => finds("inputs.preview_counts")(request) && request.searches.length > 4, TIMED_OUT);
        const queries = searchesOf(64);
        runtime.seekAll(source, queries);
        await h.settle();
        assert.throws(() => runtime.seekAll(source, queries),
            /: Data\.bindPaged: inputs\.preview_counts: timed_out: the server timed out 8 times on 64 key searches, the most one read takes, and no more are sent: what was answered is kept, and the rest is asked again after the retry gap, or at Retry\.$/);
        const sent = asked().length;
        const cutOff = answers.filter((answer) => answer.status === 503).length;
        assert.ok(cutOff >= BATCH_TIMEOUTS && cutOff <= BATCH_TIMEOUTS + BATCH_IN_FLIGHT - 1,
            `${cutOff} requests cut off: the eight the launch took, and at most the one other in flight as the last came back`);
        assert.equal(answers.length, sent, "every request sent was answered: none still waits");
        await h.settle();
        assert.equal(asked().length, sent, "and no more sent");
        const answered = new Set(answers.filter((answer) => answer.status === 200).flatMap((answer) => answer.request.searches)
            .map((search) => ("key" in search ? search.key : "")));
        assert.ok(answered.size > 0, "some parts were answered before the budget was spent");
        recover();
        runtime.clockMs = 5_000;
        runtime.seekAll(source, queries);
        await h.settle();
        assert.deepEqual(asked().slice(sent).flatMap((request) => request.searches),
            queries.filter((query) => !("key" in query && answered.has(query.key))), "only what was not answered");
        assert.deepEqual(runtime.seekAll(source, queries), some(answersOf(64, 0, R1)));
    });

    test("a batch whose last part keeps failing keeps the other parts' answers on its channel, past the searches the revision holds apart from one: the next launch asks only the last part's", async () => {
        const { R1, runtime, source } = await counted(new TestPagedRuntime());
        const count = 3 * BATCH_BOUND + 1;
        const queries = searchesOf(count);
        // Four parts: 385, 384, 384 and 384 searches. The last fails as e3's store would.
        const last = count - 384;
        assert.ok(last > MAX_LANDED_SEARCHES, "more answered than the revision holds apart from a channel");
        const recover = h.e3.fail(asks(last), DOWN);
        runtime.seekAll(source, queries);
        await h.settle();
        assert.throws(() => runtime.seekAll(source, queries), /inputs\.preview_counts: internal: the store is down/);
        assert.deepEqual(sizes(), [385, 384, 384, 384]);
        recover();
        runtime.clockMs = 5_000;
        assert.equal(runtime.seekAll(source, queries).type, "none", "asked again after the gap");
        await h.settle();
        assert.deepEqual(asked().slice(4).map((request) => request.searches), [queries.slice(last)],
            "the last part's searches alone: the channel kept every other answer");
        assert.deepEqual(runtime.seekAll(source, queries), some(answersOf(count, 0, R1)));
    });

    test("a failed batch its last reader lets go keeps its failure, and lets go what its parts kept: a reader still holding it asks only the rest, one coming back what the revision no longer holds", async () => {
        const { R1, runtime, source } = await counted(new TestPagedRuntime());
        const count = 3 * BATCH_BOUND + 1;
        const queries = searchesOf(count);
        // Four parts: 385, 384, 384 and 384 searches. The last fails as e3's store would.
        const last = count - 384;
        const recover = h.e3.fail(asks(last), DOWN);
        /** The batch read as a view reads it: its failure caught, to be said. */
        const read = () => {
            try {
                return runtime.seekAll(source, queries);
            } catch (err) {
                return err;
            }
        };
        let reader = readOnce(runtime, read);
        await h.settle();
        assert.throws(() => runtime.seekAll(source, queries), /inputs\.preview_counts: internal: the store is down/);
        assert.deepEqual(sizes(), [385, 384, 384, 384]);
        // Its reader runs again, saying the failure: it lets the batch go and holds it again, in one turn.
        reader.leave();
        reader = readOnce(runtime, read);
        await h.settle();
        // Read again after the gap, by the reader still holding it: only the rest is asked.
        runtime.clockMs = 5_000;
        assert.equal(runtime.seekAll(source, queries).type, "none");
        await h.settle();
        assert.deepEqual(asked().slice(4).map((request) => request.searches), [queries.slice(last)], "a reader still holding the batch asks only the rest");
        // Its reader goes. The failure stays, read within the gap with nothing asked; what the parts kept goes.
        reader.leave();
        await h.settle();
        assert.throws(() => runtime.seekAll(source, queries), /internal: the store is down/);
        assert.equal(asked().length, 5, "nothing asked inside the gap");
        recover();
        runtime.clockMs = 10_000;
        const again = readOnce(runtime, () => runtime.seekAll(source, queries));
        assert.equal(again.value.type, "none");
        await h.settle();
        const sent = asked().slice(5).flatMap((request) => request.searches);
        assert.equal(sent.length, count - MAX_LANDED_SEARCHES, "every search the revision does not hold apart from a channel");
        assert.deepEqual(sent.slice(-384), queries.slice(last), "the last part's among them");
        assert.deepEqual(runtime.seekAll(source, queries), some(answersOf(count, 0, R1)));
        again.leave();
    });

    test("a batch its reader lets go mid-way aborts the parts in flight and sends none still to ask; what had landed stays only where the revision holds searches apart from a channel", async () => {
        const { R1, runtime, source } = await counted(new PagedRuntime());
        // Five parts: 410, 410, 410, 410 and 409 searches.
        const count = 4 * BATCH_BOUND + 1;
        const queries = searchesOf(count);
        const held = h.e3.hold(finds("inputs.preview_counts"));
        const reader = readOnce(runtime, () => runtime.seekAll(source, queries));
        await held.holding;
        await h.settle();
        held.releaseOne();
        await h.settle();
        assert.deepEqual([held.held, sizes()], [2, [410, 410, 410]], "the first part landed, the second and third in flight");
        reader.leave();
        await h.settle();
        // One signal a batch: the parts in flight are aborted with it, and wait on e3 no longer.
        assert.deepEqual([held.held, asked().slice(1).map((request) => request.signal.aborted)], [0, [true, true]], "the parts in flight aborted");
        held.release();
        await h.settle();
        assert.equal(asked().length, 3, "no part still to ask is sent");
        assert.equal(reader.heard(), 0, "nothing landed for its reader");
        // Asked again: the channel and what it kept went; the first part's answers are among the revision's searches.
        assert.equal(runtime.seekAll(source, queries).type, "none");
        await h.settle();
        assert.deepEqual(asked().slice(3).flatMap((request) => request.searches), queries.slice(410));
        assert.deepEqual(runtime.seekAll(source, queries), some(answersOf(count, 0, R1)));
    });
});

describe("PagedRuntime — a window a reader holds is never evicted under it", () => {
    // Past the windows the runtime keeps, a landing evicts the least recently read window no reader holds, whole. A
    // window a reader's last run read stays while the reader holds it: a reader of more windows than the runtime keeps —
    // rows read a key at a time, each a key search and a one-row page — settles, each read once, where each landing
    // evicted a window the reader held, which its next run read again, and so on without end.

    /** A runtime that says what it holds of a dataset: its channels among it. */
    class HoldingRuntime extends PagedRuntime {
        held(source: PagedSource) { return this.holding(source); }
    }
    /** The counts' handle, typed from the contract East declares, with the revision a pinned handle adds. */
    const keyedHandle = (runtime: PagedRuntime) => handleOf(runtime, KeyedType, countsPath) as unknown as KeyedHandle & Pick<PagedHandle, "revision">;
    /**
     * A reader, as a view's is: each run reads under tracking, then lets go of what its last run read and subscribes
     * to what this one read, in the one turn, as a tracked read runs again; `heard` counts what it has been told since.
     */
    const readerOf = <T>(runtime: PagedRuntime, read: () => T) => {
        let held: (() => void)[] = [];
        let heard = 0;
        const tell = () => { heard += 1; };
        return {
            run(): T {
                runtime.enableTracking();
                try {
                    return read();
                } finally {
                    const tracked = runtime.disableTracking();
                    for (const leave of held) leave();
                    held = [...tracked.keys()].map((key) => runtime.subscribe(key, tell));
                }
            },
            get heard() { return heard; },
            leave() { for (const leave of held.splice(0)) leave(); },
        };
    };

    test("windows landing past the cap evict only those no reader holds, the least recently read first, whole: the window a reader holds stays, read again with nothing asked, and its reader is told nothing", async () => {
        await h.write(rows, Array.from({ length: MAX_RETAINED_WINDOWS + 8 }, (_, i) => BigInt(i)));
        const { runtime } = await known(new HoldingRuntime());
        // A reader holds the first row's window.
        const first = readerOf(runtime, () => callPage(runtime, 0n, 1n));
        assert.equal(first.run().type, "none");
        await h.settle();
        assert.deepEqual(first.run(), some([0n]));
        const told = first.heard;
        // More windows than the runtime keeps land after it, one at a time, each read where no reader holds it.
        for (let row = 1; row <= MAX_RETAINED_WINDOWS + 6; row++) {
            callPage(runtime, BigInt(row), 1n);
            await h.settle();
        }
        const asked = windows().length;
        assert.deepEqual(callPage(runtime, 0n, 1n), some([0n]), "the window its reader holds was never evicted under it");
        assert.equal(windows().length, asked, "nothing asked again");
        assert.equal(first.heard, told, "its reader is told nothing: nothing it holds moved");
        const source = runtime.sourceOf(handleOf(runtime, rowsTypeValue, rowsPath).id);
        assert.ok(source !== undefined, "the runtime serves the handle it built");
        const { channels } = runtime.held(source);
        assert.ok(channels <= MAX_RETAINED_WINDOWS + 1,
            `the runtime holds ${channels} channels, past the ${MAX_RETAINED_WINDOWS} windows it keeps, the reader's among them, and the total`);
        // The windows no reader holds went, the least recently read first, whole: the second row's is asked again.
        assert.equal(callPage(runtime, 1n, 1n).type, "none");
        assert.equal(windows().length, asked + 1);
        await h.settle();
        first.leave();
    });

    test("a cut of several rows is a window the cap counts, and a one-row cut is kept apart from them: the window they are cut from stays (#1596)", async () => {
        const length = 4 * MAX_RETAINED_WINDOWS;
        await h.write(rows, Array.from({ length }, (_, i) => BigInt(i)));
        const { runtime } = await known(new HoldingRuntime());
        assert.equal(callPage(runtime, 0n, BigInt(length)).type, "none");
        await h.settle();
        const source = runtime.sourceOf(handleOf(runtime, rowsTypeValue, rowsPath).id);
        assert.ok(source !== undefined, "the runtime serves the handle it built");
        // More two-row cuts than the windows the runtime keeps, each read where no reader holds it.
        for (let at = 0; at < 2 * MAX_RETAINED_WINDOWS; at++) assert.equal(callPage(runtime, BigInt(2 * at), 2n).type, "some");
        const { channels } = runtime.held(source);
        assert.ok(channels <= MAX_RETAINED_WINDOWS + 1,
            `the runtime holds ${channels} channels, past the ${MAX_RETAINED_WINDOWS} windows it keeps and the total`);
        // Every row a row at a time, as a sheet's row checks read them: each a one-row cut, which pushes no window out.
        for (let row = 0; row < length; row++) assert.equal(callPage(runtime, BigInt(row), 1n).type, "some");
        assert.equal(callPage(runtime, 0n, BigInt(length)).type, "some", "the window they are cut from stays");
        assert.equal(windows().length, 1, "every cut from the window that landed, nothing asked again");
    });

    test("a reader of more rows a row at a time than the one-row cuts the runtime keeps has them looked at once as it cuts them: its cuts stay, and reading them again looks at none to let one go; cuts no reader holds go once a look's worth more are kept, and the cuts are back within the cap once the reader lets its own go (#1596)", async () => {
        /** A runtime that counts how often it asks whether a reader holds a channel: what a look at the cuts asks of each. */
        class LookingRuntime extends HoldingRuntime {
            looks = 0;
            protected override isTracked(key: string): boolean { this.looks += 1; return super.isTracked(key); }
            protected override isSubscribed(key: string): boolean { this.looks += 1; return super.isSubscribed(key); }
        }
        // More rows than the cuts the runtime keeps, as a sheet's row checks read over its resident windows, and twice
        // as many more as are kept between two looks, which no reader will hold.
        const held = MAX_RETAINED_CUTS + 904;
        const length = held + 2 * CUTS_BETWEEN_LOOKS;
        await h.write(rows, Array.from({ length }, (_, i) => BigInt(i)));
        const { runtime } = await known(new LookingRuntime());
        const page = handleOf(runtime, rowsTypeValue, rowsPath).page;
        const source = runtime.sourceOf(handleOf(runtime, rowsTypeValue, rowsPath).id);
        assert.ok(source !== undefined, "the runtime serves the handle it built");
        // A reader of every row in one window, and of its first rows a row at a time: each a one-row cut of that window.
        const reader = readerOf(runtime, () => {
            if (page(0n, BigInt(length)).type === "none") return false;
            for (let row = 0; row < held; row++) assert.equal(page(BigInt(row), 1n).type, "some", `row ${row}`);
            return true;
        });
        assert.equal(reader.run(), false, "the window is asked for");
        await h.settle();

        // Its first run cuts them all: past the cap every cut is its own, and they are looked at once, not once a cut.
        runtime.looks = 0;
        assert.equal(reader.run(), true);
        assert.ok(runtime.looks <= 2 * held, `cutting ${held} rows asked ${runtime.looks} times whether a reader holds a channel`);
        await h.settle();
        assert.equal(runtime.held(source).channels, held + 2, "every cut it holds stays, beside the window and the total");

        // Read again, every cut is one it holds: nothing is looked at to let one go.
        runtime.looks = 0;
        assert.equal(reader.run(), true);
        assert.ok(runtime.looks <= 2 * held, `reading ${held} held cuts again asked ${runtime.looks} times whether a reader holds a channel`);
        await h.settle();
        assert.equal(runtime.held(source).channels, held + 2, "and every cut it holds stays");

        // Rows no reader holds, a row at a time: their cuts go as a look's worth have been kept, never piling up.
        for (let row = held; row < length; row++) assert.equal(page(BigInt(row), 1n).type, "some", `row ${row}`);
        const { channels } = runtime.held(source);
        assert.ok(channels <= held + CUTS_BETWEEN_LOOKS + 2,
            `after ${length - held} cuts no reader holds the runtime holds ${channels} channels: the reader's ${held} cuts, at most ${CUTS_BETWEEN_LOOKS} more, the window and the total`);
        assert.equal(reader.run(), true, "the reader's cuts were let go under none of them");
        assert.equal(windows().length, 1, "and nothing was asked again");

        // It lets them go: the cuts are back within the cap.
        reader.leave();
        await h.settle();
        assert.ok(runtime.held(source).channels <= MAX_RETAINED_CUTS + 2,
            `once its reader lets them go the runtime holds ${runtime.held(source).channels} channels, past the ${MAX_RETAINED_CUTS} cuts it keeps, the window and the total`);
    });

    test("a reader of more rows by key than the windows the runtime keeps — each its key sought, then a one-row page at the row found — settles, each key sought once and each row read once; once it lets them go, the windows no reader holds are back within the cap", async () => {
        const keyed = Array.from({ length: MAX_RETAINED_WINDOWS + 6 }, (_, i) => `k${String(i).padStart(2, "0")}`);
        await h.write(counts, new SortedMap(keyed.map((key, i) => [key, BigInt(i)] as const), keys));
        const { runtime } = await known(new HoldingRuntime(), (r) => keyedHandle(r).revision!());
        const handle = keyedHandle(runtime);
        const seek = handle.seek;
        assert.ok(seek.type === "some", "the source must declare the capability");
        const literal = printFor(StringType);
        /** One row by its key, as a builder reads one (`readKeyedEntry`, e3-ui's `scheduleEntryByKey`): its key sought, then a one-row page at the row the search found. */
        const byKey = (key: string): option<bigint> => {
            const found = seek.value(variant("key", literal(key)));
            if (found.type === "none" || !found.value.found) return none;
            const page = handle.page(found.value.row, 1n);
            return page.type === "none" ? none : some(page.value.get(key)!);
        };
        const reader = readerOf(runtime, () => keyed.map(byKey));
        let read = reader.run();
        for (let runs = 1; runs < 16 && read.some((row) => row.type === "none"); runs++) {
            await h.settle();
            read = reader.run();
        }
        assert.deepEqual(read, keyed.map((_, i) => some(BigInt(i))), "every row read: the reader settled");
        assert.deepEqual(searches().map((search) => search.key).sort(), keyed.map((key) => literal(key)).sort(), "each key sought once");
        assert.deepEqual(windows("inputs.preview_counts").map((window) => window.offset).sort((a, b) => a - b), keyed.map((_, i) => i),
            "each row's one-row page read once");
        // It lets them go: the windows no reader holds are back within the cap, its searches' bounds held apart from a channel.
        reader.leave();
        await h.settle();
        const source = runtime.sourceOf(handle.id);
        assert.ok(source !== undefined, "the runtime serves the handle it built");
        const { channels } = runtime.held(source);
        assert.ok(channels <= MAX_RETAINED_WINDOWS + 1,
            `once its reader lets them go the runtime holds ${channels} channels, past the ${MAX_RETAINED_WINDOWS} windows it keeps and the total`);
    });
});
