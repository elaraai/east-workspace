/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Tests for `RecordRuntime` — the `Record.bind` platform runtime — on e3
 * itself (#1378): its default API describes, mutates and reads the history of
 * the records the Record.bind examples' module deploys (the counter, with its
 * increment, reset and take, and the jobs, with their patch door) and an
 * outline whose state is a tree, and its
 * read side is the dataset cache's, over e3 too. A write in flight is one the
 * harness holds on its way to e3, a lost answer or a refused history is a fault
 * there, another session's write is a real commit, and a write past e3's
 * deadline is one whose unit the harness holds as it starts while the clock e3
 * times it by moves on. What a test counts it reads from the request log, and
 * terminal states are awaited by settling on e3's requests.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
    ArrayType,
    BlobType,
    EastTypeValueType,
    IntegerType,
    PatchType,
    SortedMap,
    StringType,
    StructType,
    canonicalTypeValue,
    compareFor,
    decodeBeast2For,
    diffFor,
    encodeBeast2For,
    equalFor,
    isValueOf,
    none,
    printFor,
    toEastTypeValue,
    variant,
    type ValueTypeOf,
} from "@elaraai/east";
import { FuncDraftType, RecordBindHandleType, RecordOutcomeType } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/bind/record/record";
import * as fixtures from "@elaraai/e3-ui/fixtures/bind/record/record";
import { recordLine } from "@elaraai/e3-api-client";
import { MutationsRequestType, RecordCommitInfoType, type TreePath } from "@elaraai/e3-types";
import type { E3Request } from "../src/e3-web.test-utils.js";
import {
    RecordRuntime,
    createDefaultRecordApi,
    recordChannelKey,
    signatureOfRecordHandleType,
    type RecordApi,
} from "../src/platform/record-runtime.js";
import { e3Spec } from "./fixtures/e3.js";

const h = e3Spec({ "bind/record/record": ex, "bind/record/record.fixtures": fixtures });

/** e3's deadline for a mutation that names none: what its reducer's unit runs under. */
const MUTATION_DEADLINE_MS = 60_000;

type Job = ValueTypeOf<typeof ex.JobType>;
const CUT: Job = { task: "Cut", qty: 2n };

const CounterHandle = RecordBindHandleType(IntegerType, { increment: [IntegerType], take: [IntegerType] });
const JobsType = ex.jobs.type;
const JobsHandleType = RecordBindHandleType(JobsType, { patch: [PatchType(JobsType)] });
/** A handle on the counter, as `Record.bind` builds it. */
type Handle = ValueTypeOf<typeof CounterHandle>;
/** A handle on the jobs record, through its patch door. */
type JobsHandle = ValueTypeOf<typeof JobsHandleType>;
const OutlineType = fixtures.outline.type;
const OutlineHandleType = RecordBindHandleType(OutlineType, { patch: [PatchType(OutlineType)] });
/** A handle on the outline, a tree, through its patch door. */
type OutlineHandle = ValueTypeOf<typeof OutlineHandleType>;

/** A patch of the jobs that takes job `a` from `before` to `after`, as a client drafts it from what it read. */
function jobUpdate(before: Job, after: Job): unknown {
    return variant("patch", new SortedMap([["a", variant("update", diffFor(ex.JobType)(before, after))]], compareFor(StringType)));
}

/** Whether a request runs the mutation named. */
const mutates = (name: string) => (request: E3Request) => request.kind === "mutate" && request.name === name;

/**
 * A runtime over e3's record API in the test's workspace, its read side a
 * dataset cache that has loaded the record and polls it, and a handle bound to
 * it.
 *
 * @param record - The record the handle binds; the counter unless given
 * @param handleType - The handle's type; the counter's unless given
 */
async function newRuntime(record: { readonly name: string; readonly path: TreePath } = ex.counter, handleType: StructType = CounterHandle) {
    const bound = await h.bindRecord(record, handleType, { whole: true });
    return { ...bound, handle: bound.handle as Handle };
}

/** The runtime over the jobs record, once another session has committed job `a` as `CUT`. */
async function jobsRuntime() {
    await h.patch(ex.jobs, new SortedMap([["a", CUT]], compareFor(StringType)));
    const made = await newRuntime(ex.jobs, JobsHandleType);
    return { ...made, handle: made.handle as unknown as JobsHandle };
}

/**
 * Settles once a handle's write has ended, as its channel tells: however long
 * e3's client waits between its tries of a write the network failed, which no
 * request in flight shows.
 *
 * @param runtime - The runtime the handle is bound through
 * @param record - The record the handle writes
 * @param handle - The handle
 */
function ended(runtime: RecordRuntime, record: string, handle: Handle): Promise<void> {
    return new Promise((resolve) => {
        let off = () => {};
        const check = () => {
            if (handle.mutate.status().type === "running") return;
            off();
            resolve();
        };
        off = runtime.subscribe(recordChannelKey(h.workspace, record), check);
        check();
    });
}

/** What the page's requests carried to a record: how many Saves each, of which mutations. */
const requested = (): string[][] => h.requests("mutate").map((request) => decodeBeast2For(MutationsRequestType)(request.body!).saves.map((save) => save.mutation));

/** The arguments of each Save sent of a mutation, in order, as the bytes it sent. */
const savesSent = (name: string): Uint8Array[][] =>
    h.requests("mutate").flatMap((request) => decodeBeast2For(MutationsRequestType)(request.body!).saves).filter((save) => save.mutation === name).map((save) => save.args);

/** And each decoded as an Integer. */
const sentIntegers = (name: string): bigint[] => savesSent(name).map(([arg]) => decodeBeast2For(IntegerType)(arg!));

// =============================================================================
// signatureOfRecordHandleType
// =============================================================================

describe("signatureOfRecordHandleType (record)", () => {
    test("recovers the state type and per-mutation arg types", () => {
        const sig = signatureOfRecordHandleType(toEastTypeValue(RecordBindHandleType(IntegerType, { increment: [IntegerType], add: [IntegerType, StringType] })));
        assert.equal(sig.stateType.type, "Integer");
        assert.equal(sig.mutations.get("increment")!.length, 1);
        assert.equal(sig.mutations.get("increment")![0]!.type, "Integer");
        assert.equal(sig.mutations.get("add")!.length, 2);
        assert.equal(sig.mutations.get("add")![1]!.type, "String");
    });

    test("rejects a non-struct handle type", () => {
        assert.throws(() => signatureOfRecordHandleType(toEastTypeValue(IntegerType)), /must be a Struct/);
    });
});

// =============================================================================
// Read side (via cache)
// =============================================================================

describe("RecordRuntime — read side", () => {
    test("read() decodes the state the cache loaded from e3", async () => {
        const { handle } = await newRuntime();
        assert.equal(handle.read(), 0n);
    });

    test("read() throws when the record is not loaded", async () => {
        const { handle: bound } = await h.bindRecord(ex.counter, CounterHandle);
        const handle = bound as Handle;
        assert.throws(() => handle.read(), /not loaded/);
    });

    test("binding lists the record name + mutation names from the handle type", async () => {
        const { handle } = await newRuntime();
        assert.equal(handle.binding.name, "counter");
        assert.deepEqual(handle.binding.mutations, ["increment", "take"]);
    });
});

// =============================================================================
// Mutation lifecycle
// =============================================================================

describe("RecordRuntime — mutation lifecycle", () => {
    test("idle until first mutation; running while in flight; committed once e3 commits", async () => {
        const { handle } = await newRuntime();
        assert.equal(handle.mutate.status().type, "idle");
        assert.equal(handle.mutate.pending(), false);

        const held = h.e3.hold(mutates("increment"));
        handle.mutate.increment(5n);
        await held.holding;
        assert.equal(handle.mutate.status().type, "running");
        assert.equal(handle.mutate.pending(), true);

        held.release();
        await h.settle();
        assert.equal(handle.mutate.status().type, "committed");
        assert.equal(handle.mutate.error().type, "none");
        assert.equal(handle.mutate.pending(), false);
        assert.equal(await h.read(ex.counter), 5n);
    });

    test("args are beast2-encoded per the mutation's declared types", async () => {
        const { handle } = await newRuntime();
        handle.mutate.increment(7n);
        await h.settle();
        assert.deepEqual(sentIntegers("increment"), [7n]);
        assert.equal(await h.read(ex.counter), 7n);
    });

    test("a committed mutation refreshes the dataset cache once: one status poll, which loads the record's new state", async () => {
        // The record is read whole, and polled.
        const { handle } = await newRuntime();
        const polls = h.requests("status").length;

        handle.mutate.increment(1n);
        await h.settle();
        assert.equal(handle.mutate.status().type, "committed");
        assert.equal(h.requests("status").length, polls + 1);
        assert.equal(handle.read(), 1n);
    });

    test("a write another session's commit left stale maps onto a conflict", async () => {
        const { handle } = await jobsRuntime();
        await h.patch(ex.jobs, new SortedMap([["a", { task: "Cut", qty: 5n }]], compareFor(StringType)));

        // Drafted from the job as the runtime read it: a cut of 2.
        handle.mutate.patch(jobUpdate(CUT, { task: "Cut", qty: 3n }));
        await h.settle();
        assert.equal(handle.mutate.status().type, "failed");
        assert.equal(handle.mutate.error().value!.kind.type, "conflict");
    });

    test("a reducer that fails maps onto failed, its message what the reducer raised, with its exit code and stderr", async () => {
        const { handle } = await newRuntime();
        handle.mutate.take(5n);
        await h.settle();
        assert.equal(handle.mutate.status().type, "failed");
        const error = handle.mutate.error().value!;
        assert.ok(error.kind.type === "failed");
        assert.equal(error.kind.value.exitCode, 1n);
        assert.equal(error.message, "the counter holds fewer than that");
        assert.match(error.stderr, /^Error: the counter holds fewer than that\n {2}at /);
    });

    test("a write whose runner e3 could not start says why, and one whose runner said nothing its exit code", async () => {
        const missing = "e3 cannot run east-c: it is not installed here";
        for (const [stderr, message] of [
            [`Error: ${missing}`, missing],
            ["e3: runner killed by SIGKILL\n", "reducer exited with code -1"],
        ] as const) {
            const { cache, runtime, handle } = await newRuntime();
            const api = createDefaultRecordApi(h.e3.apiUrl, h.e3.repo, h.options);
            runtime.initialize({ ...api, line: (_workspace, _record, changed) => recordLine({
                send: async ({ saves }) => ({ heard: { begun: "", count: 0n }, requestBytes: 1n << 20n, asks: [], saves: saves.map(() => variant("failed", { exitCode: -1n, stderr })), error: none }),
                changed, late: 10_000,
            }) }, cache, h.workspace);
            handle.mutate.increment(1n);
            await h.settle();
            assert.equal(handle.mutate.error().value!.message, message);
        }
    });

    test("a mutation past e3's deadline maps onto timed_out", async (t) => {
        const { runtime, handle } = await newRuntime();
        // e3 times a mutation's reducer from when it starts it: held as it starts, it runs on past its deadline while
        // the clock e3 times it by moves on. The clock is e3's until the write has ended: e3 clears its deadline's
        // timer as the run stops, which only the clock that set it knows. e3 serves a reducer it has run over the same
        // state and arguments from its execution cache, the repository's, so this write's amount is its own.
        const units = h.e3.holdUnits();
        t.mock.timers.enable({ apis: ["setTimeout"] });
        handle.mutate.increment(60n);
        await units.holding;
        t.mock.timers.tick(MUTATION_DEADLINE_MS);
        await ended(runtime, ex.counter.name, handle);
        t.mock.timers.reset();
        await h.settle();
        assert.equal(handle.mutate.status().type, "failed");
        assert.equal(handle.mutate.error().value!.kind.type, "timed_out");
        assert.match(handle.mutate.error().value!.message, new RegExp(`timed out after ${MUTATION_DEADLINE_MS}ms`));
    });

    test("a write the network never carries is not saved, for no connection: the record is asked, which will never take it, and nothing is refreshed", async () => {
        const { runtime, handle } = await newRuntime();
        const polls = h.requests("status").length;

        h.e3.fail(mutates("increment"), "network");
        handle.mutate.increment(1n);
        await ended(runtime, ex.counter.name, handle);
        await h.settle();
        const error = handle.mutate.error().value!;
        assert.ok(error.kind.type === "not_saved");
        assert.deepEqual([error.kind.value.type, error.message], ["no_connection", "Not saved. No connection."]);
        assert.equal(h.requests("status").length, polls, "no refresh");
        assert.equal(await h.read(ex.counter), 0n);
    });
});

// =============================================================================
// What of several writes is said, and until when
// =============================================================================

describe("RecordRuntime — what several writes say (east-workspace#2176)", () => {
    const LOOK = "Look at the record, and press again only if it isn't there.";
    /** Who pressed one of the others reads it too, and theirs is in. */
    const REFUSED = `the counter holds fewer than that. ${LOOK}`;
    /** What the handle says: its status, and why. */
    const says = (handle: Handle): [string, string | undefined] => {
        const error = handle.mutate.error();
        return [handle.mutate.status().type, error.type === "some" ? error.value.message : undefined];
    };

    for (const way of ["in one request", "the second and the third in the next one"] as const) {
        test(`three presses, ${way}: the second is refused and the third lands, and the refusal stands until the next press`, async () => {
            const { handle } = await newRuntime();
            if (way === "in one request") { handle.mutate.increment(5n); handle.mutate.take(7n); handle.mutate.increment(1n); await h.settle(); }
            else {
                const held = h.e3.hold(mutates("increment"));
                handle.mutate.increment(5n);
                await held.holding;
                handle.mutate.take(7n);
                handle.mutate.increment(1n);
                assert.deepEqual(says(handle), ["running", undefined], "one request at a time: what was pressed meanwhile waits");
                held.release();
                await h.settle();
            }
            assert.deepEqual(requested(), way === "in one request" ? [["increment", "take", "increment"]] : [["increment"], ["take", "increment"]]);
            assert.equal(await h.read(ex.counter), 6n, "the third is in");
            assert.deepEqual(says(handle), ["failed", REFUSED]);
            await h.settle();
            assert.deepEqual(says(handle), ["failed", REFUSED], "told for as long as nobody presses");

            handle.mutate.increment(1n);
            assert.deepEqual(says(handle), ["running", undefined], "pressed by a person who has been told");
            await h.settle();
            assert.deepEqual(says(handle), ["committed", undefined]);
        });
    }

    for (const which of ["the first", "the second", "both"] as const) {
        test(`two presses, and the connection takes ${which}: who made either reads the same words, which say "not saved" only where neither is in`, async () => {
            const { runtime, handle } = await newRuntime();
            const taken = { "the first": [1n], "the second": [10n], both: [1n, 10n] }[which];
            const held = h.e3.hold(mutates("increment"));
            // Each try of a request, whichever of the two it carries
            h.e3.fail((request) => mutates("increment")(request) && decodeBeast2For(MutationsRequestType)(request.body!).saves.some(({ args }) => taken.includes(decodeBeast2For(IntegerType)(args[0]!))), "network");
            const first = handle.commit.increment("one", 1n);
            await held.holding;
            const second = handle.commit.increment("two", 10n);
            held.release();
            await ended(runtime, ex.counter.name, handle);
            const isIn = [(await first).type, (await second).type].map((type) => type === "committed");
            assert.deepEqual(isIn, { "the first": [false, true], "the second": [true, false], both: [false, false] }[which]);
            assert.equal(await h.read(ex.counter), { "the first": 10n, "the second": 1n, both: 0n }[which]);
            assert.deepEqual(says(handle), ["failed", which === "both" ? "Not saved. No connection." : `Not known whether this was saved. ${LOOK}`]);
        });
    }

    test("one that is refused before it is sent stands just so, though one made before it lands after", async () => {
        // The counter's reset takes no argument: this handle gives it one.
        const { handle } = await newRuntime(ex.counter, RecordBindHandleType(IntegerType, { increment: [IntegerType], reset: [IntegerType] }));
        const held = h.e3.hold(mutates("increment"));
        handle.mutate.increment(5n);
        await held.holding;
        (handle.mutate as unknown as { reset: (n: bigint) => null }).reset(1n);
        held.release();
        await h.settle();
        const [status, message] = says(handle);
        assert.equal(status, "failed");
        assert.match(message!, /signature mismatch for mutation "reset"/);
        assert.equal(await h.read(ex.counter), 5n);

        handle.mutate.increment(1n);
        await h.settle();
        assert.deepEqual(says(handle), ["committed", undefined]);
    });

    test("a table's write is refused while a button's is on its way, and the table makes its next one before that lands: with all in, nothing is said of the first", async () => {
        const { handle } = await newRuntime();
        const [refused, button] = [h.e3.hold(mutates("take")), h.e3.hold(mutates("increment"))];
        const first = handle.commit.take("one", 7n);
        await refused.holding;
        handle.mutate.increment(5n);
        refused.release();
        assert.equal((await first).type, "failed");
        await button.holding;
        const next = handle.commit.take("two", 2n);
        assert.deepEqual(says(handle), ["running", undefined]);
        button.release();
        assert.equal((await next).type, "committed");
        await h.settle();
        assert.deepEqual([await h.read(ex.counter), says(handle)], [3n, ["committed", undefined]]);
    });

    test("a button's press was refused, which the page has said, and a button is pressed while a table's write is on its way: with both in, nothing is said of the first", async () => {
        const { handle } = await newRuntime();
        handle.mutate.take(7n);
        await h.settle();
        assert.deepEqual(says(handle), ["failed", "the counter holds fewer than that"]);
        const table = h.e3.hold(mutates("increment"));
        void handle.commit.increment("one", 5n);
        await table.holding;
        handle.mutate.take(2n);
        table.release();
        await h.settle();
        assert.deepEqual([await h.read(ex.counter), says(handle)], [3n, ["committed", undefined]]);
    });
});

// =============================================================================
// commit.<name> — the awaited write
// =============================================================================

describe("RecordRuntime — the awaited write", () => {
    test("commit.<name> runs on the mutate channel and resolves to e3's outcome", async () => {
        const { handle } = await newRuntime();
        const held = h.e3.hold(mutates("increment"));
        const written = handle.commit.increment("req-1", 5n);
        await held.holding;
        assert.equal(handle.mutate.status().type, "running");
        assert.equal(handle.mutate.pending(), true);

        held.release();
        const outcome = await written;
        assert.equal(outcome.type, "committed");
        const { commits } = await h.history(ex.counter);
        assert.equal(outcome.value["commitHash"], commits[0]!.hash, "the commit e3 made, the record's head");
        assert.equal(handle.mutate.status().type, "committed");
        assert.deepEqual(sentIntegers("increment"), [5n]);
    });

    test("a write made again by its request's id is answered as it ended, and sent once; each without one is a write of its own", async () => {
        const { handle } = await newRuntime();
        const first = await handle.commit.increment("req-7", 1n), again = await handle.commit.increment("req-7", 1n);
        assert.ok(equalFor(RecordOutcomeType)(first, again));
        assert.equal(h.requests("mutate").length, 1);
        await handle.commit.increment("", 1n);
        await handle.commit.increment("", 1n);
        assert.equal(await h.read(ex.counter), 3n);
        // Numbered by the page, in the order they were made.
        const from = h.requests("mutate").map((request) => decodeBeast2For(MutationsRequestType)(request.body!).from.value!);
        assert.deepEqual(from.map(({ first }) => first), [1n, 2n, 3n]);
        assert.equal(new Set(from.map(({ page }) => page)).size, 1);
    });

    test("a conflict reads the record and its history again before it settles", async () => {
        const { runtime, handle } = await jobsRuntime();
        const key = recordChannelKey(h.workspace, ex.jobs.name);
        handle.history();
        await h.settle();
        assert.ok(runtime.getKeyVersion(key) > 0, "history loaded");
        assert.equal(handle.history().value!.length, 2, "the initial state, and the job another session committed");
        await h.patch(ex.jobs, new SortedMap([["a", { task: "Cut", qty: 5n }]], compareFor(StringType)));

        const outcome = await handle.commit.patch("req-2", jobUpdate(CUT, { task: "Cut", qty: 3n }));
        assert.equal(outcome.type, "conflict");
        // Settled only once both were read again: no wait needed to see them.
        assert.equal(handle.history().value!.length, 3);
        assert.equal(handle.read().get("a")!.qty, 5n);
        // A stale write is resubmitted from a fresh read, never retried as it was.
        assert.match(handle.mutate.error().value!.message, /no longer matches the record .*re-read it and resubmit/);
    });

    test("one that never reached e3 is not saved, for no connection; one of a record that e3 has not is refused, in e3's words", async () => {
        const { runtime, handle } = await newRuntime();
        h.e3.fail(mutates("increment"), "network");
        const outcomeEqual = equalFor(RecordOutcomeType);
        assert.ok(outcomeEqual(await handle.commit.increment("req-3", 1n), variant("not_saved", variant("no_connection", null))));

        const undescribed = runtime.buildHandle(toEastTypeValue(CounterHandle), "no_such_record") as unknown as Handle;
        assert.equal(printFor(RecordOutcomeType)(await undescribed.commit.increment("", 1n)), `.invalid (message="dataset not found")`);
    });

    test("a mutation the deployed record lacks is invalid, and nothing is sent", async () => {
        // The jobs record's one mutation is its patch door: it has no increment.
        const { handle } = await newRuntime(ex.jobs);
        const outcome = await handle.commit.increment("req-4", 1n);
        assert.equal(outcome.type, "invalid");
        assert.deepEqual(h.requests("mutate"), []);
    });

    test("a handle type exported before the awaited write binds without it", async () => {
        const { runtime } = await newRuntime();
        const fields = RecordBindHandleType(IntegerType, { increment: [IntegerType] }).fields;
        const { commit: _commit, draft: _draft, ...released } = fields;
        const handle = runtime.buildHandle(toEastTypeValue(StructType(released)), "counter-before") as Record<string, unknown>;
        assert.equal("commit" in handle, false);
        assert.equal(typeof (handle["mutate"] as Record<string, unknown>)["increment"], "function");
    });
});

// =============================================================================
// draft.<name> — the write not made
// =============================================================================

describe("RecordRuntime — the write not made (#1620)", () => {
    const draftEqual = equalFor(FuncDraftType);
    const bytesEqual = equalFor(ArrayType(BlobType));
    const integerBytes = encodeBeast2For(IntegerType);
    /** The arguments the last request of the mutation named sent, as the bytes it sent. */
    const sentArgs = (name: string) => savesSent(name).at(-1)!;

    test("draft.<name> answers the call as a draft and asks nothing of e3, the cache or the channel: no request, no key read, no status moved, no reader told", async () => {
        const { runtime, handle } = await newRuntime();
        const key = recordChannelKey(h.workspace, ex.counter.name);
        const requests = h.requests().length;
        const version = runtime.getKeyVersion(key);
        let told = 0;
        const stop = runtime.subscribe(key, () => { told++; });
        runtime.enableTracking();
        const draft = handle.draft.increment(7n);
        const read = runtime.disableTracking();
        await h.settle();
        stop();
        assert.ok(draftEqual(draft, { record: "counter", mutation: "increment", args: [integerBytes(7n)] }));
        assert.deepEqual([h.requests().length, read.size, runtime.getKeyVersion(key), told], [requests, 0, version, 0]);
        assert.equal(handle.mutate.status().type, "idle");
        assert.equal(await h.read(ex.counter), 0n, "nothing is committed");
        assert.equal((await h.history(ex.counter)).commits.length, 1, "and the record's history is its initial state alone");
    });

    test("a draft holds the bytes a commit of the same arguments sends: an Integer's, and a patch's", async () => {
        const { handle } = await newRuntime();
        const bumped = handle.draft.increment(5n);
        await handle.commit.increment("req-1", 5n);
        assert.ok(bytesEqual(bumped.args, sentArgs("increment")));

        const { handle: jobs } = await jobsRuntime();
        const change = jobUpdate(CUT, { task: "Cut", qty: 3n });
        const moved = jobs.draft.patch(change);
        assert.deepEqual([moved.record, moved.mutation], ["jobs", "patch"]);
        assert.equal((await jobs.commit.patch("req-2", change)).type, "committed");
        assert.ok(bytesEqual(moved.args, sentArgs("patch")));
    });

    test("a draft is made unasked: of a mutation the deployed record lacks, which e3 refuses with the call it is passed to, and with no workspace to ask", async () => {
        // The jobs record's one mutation is its patch door: it has no increment.
        const { handle } = await newRuntime(ex.jobs);
        const draft = handle.draft.increment(1n);
        await h.settle();
        assert.ok(draftEqual(draft, { record: "jobs", mutation: "increment", args: [integerBytes(1n)] }));
        assert.deepEqual([h.requests("describe"), h.requests("mutate")], [[], []]);

        const unbound = new RecordRuntime().buildHandle(toEastTypeValue(CounterHandle), ex.counter.name) as unknown as Handle;
        assert.ok(draftEqual(unbound.draft.take(2n), { record: "counter", mutation: "take", args: [integerBytes(2n)] }));
    });

    test("a handle type exported before drafts binds without them, its writes as they were", async () => {
        const { runtime } = await newRuntime();
        const { draft: _draft, ...released } = RecordBindHandleType(IntegerType, { increment: [IntegerType] }).fields;
        const handle = runtime.buildHandle(toEastTypeValue(StructType(released)), "counter-before-drafts") as Record<string, unknown>;
        assert.equal("draft" in handle, false);
        assert.equal(typeof (handle["commit"] as Record<string, unknown>)["increment"], "function");
        assert.equal(typeof (handle["mutate"] as Record<string, unknown>)["increment"], "function");
    });
});

// =============================================================================
// start() — launch the workspace dataflow
// =============================================================================

describe("RecordRuntime — start", () => {
    /** The dataflow runs the test's code launched. */
    const launches = () => h.requests("dataflow").filter((request) => request.method === "POST");

    test("start with no mutation in flight launches the workspace dataflow at once", async () => {
        const { handle } = await newRuntime();
        handle.start();
        await h.settle();
        assert.equal(launches().length, 1);
    });

    test("start drains an in-flight mutation before launching", async () => {
        const { handle } = await newRuntime();
        const held = h.e3.hold(mutates("increment"));
        handle.mutate.increment(1n);
        await held.holding;
        assert.equal(handle.mutate.status().type, "running");
        // The launch is asked for while the mutation is still in flight; it waits for it to settle.
        handle.start();
        await h.settle();
        assert.deepEqual(launches(), []);

        held.release();
        await h.settle();
        assert.equal(launches().length, 1);
        const order = h.requests().filter((request) => mutates("increment")(request) || launches().includes(request)).map((request) => request.kind);
        assert.deepEqual(order, ["mutate", "dataflow"], "the run reads the committed state");
    });
});

// =============================================================================
// Validation
// =============================================================================

describe("RecordRuntime — validation", () => {
    test("unknown mutation parks failed/invalid; nothing is sent", async () => {
        const { handle } = await newRuntime(ex.jobs);
        handle.mutate.increment(1n);
        await h.settle();
        assert.equal(handle.mutate.status().type, "failed");
        assert.equal(handle.mutate.error().value!.kind.type, "invalid");
        assert.deepEqual(h.requests("mutate"), []);
    });

    test("arity mismatch parks failed/invalid; nothing is sent", async () => {
        // The counter's reset takes no argument; this handle gives it one.
        const { handle } = await newRuntime(ex.counter, RecordBindHandleType(IntegerType, { reset: [IntegerType] }));
        (handle.mutate as unknown as { reset: (n: bigint) => null }).reset(1n);
        await h.settle();
        assert.equal(handle.mutate.status().type, "failed");
        assert.match(handle.mutate.error().value!.message, /signature mismatch/);
        assert.deepEqual(h.requests("mutate"), []);
    });

    test("a recursive record's patch validates whatever ids its wrappers carry — the deployed signature is another build's, numbered as its process numbered them", async () => {
        const bound = await h.bindRecord(fixtures.outline, OutlineHandleType, { whole: true });
        const api = createDefaultRecordApi(h.e3.apiUrl, h.e3.repo, h.options);
        // The signature as a package exported by another process gives it: its wrappers numbered from 0, as east-c's IR
        // normalizer numbers them, where this process numbers a recursive type once, as it first builds it.
        const elsewhere: RecordApi = {
            ...api,
            describe: async (workspace, record) => {
                const signature = await api.describe(workspace, record);
                return { ...signature, mutations: signature.mutations.map((m) => ({ ...m, argTypes: m.argTypes.map((t) => canonicalTypeValue(t)) })) };
            },
        };
        const deployed = (await elsewhere.describe(h.workspace, fixtures.outline.name)).mutations.find((m) => m.name === "patch")!.argTypes[0]!;
        const printTypeValue = printFor(EastTypeValueType);
        assert.notEqual(printTypeValue(deployed), printTypeValue(toEastTypeValue(PatchType(OutlineType))));

        const runtime = new RecordRuntime();
        runtime.initialize(elsewhere, bound.cache, h.workspace);
        const handle = runtime.buildHandle(toEastTypeValue(OutlineHandleType), fixtures.outline.name) as unknown as OutlineHandle;
        const renamed = new SortedMap([["intro", { title: "Introduction", children: [] }]], compareFor(StringType));
        handle.mutate.patch(diffFor(OutlineType)(fixtures.outline.default!, renamed));
        await h.settle();
        assert.equal(handle.mutate.error().type, "none");
        assert.equal(handle.mutate.status().type, "committed");
        assert.equal(h.requests("mutate").length, 1);
    });

    test("describe is fetched once across many mutations", async () => {
        const { handle } = await newRuntime();
        handle.mutate.increment(1n);
        await h.settle();
        assert.equal(handle.mutate.status().type, "committed");
        handle.mutate.increment(1n);
        await h.settle();
        assert.equal(h.requests("mutate").length, 2);
        assert.equal(h.requests("describe").length, 1);
    });
});

// =============================================================================
// In order + cancel
// =============================================================================

describe("RecordRuntime — in order + cancel", () => {
    test("a write made while another is on its way waits for it, and lands after it", async () => {
        const { handle } = await newRuntime();
        const first = h.e3.hold(mutates("increment"));
        handle.mutate.increment(5n);
        await first.holding;

        // Taken first, it would be refused: the counter holds nothing.
        handle.mutate.take(3n);
        await h.settle();
        assert.equal(handle.mutate.status().type, "running");
        assert.deepEqual(requested(), [["increment"]]);

        first.release();
        await h.settle();
        assert.equal(handle.mutate.status().type, "committed");
        assert.equal(await h.read(ex.counter), 2n);
    });

    test("cancel marks cancelled and discards the late response", async () => {
        const { handle } = await newRuntime();
        const held = h.e3.hold(mutates("increment"));
        handle.mutate.increment(1n);
        await held.holding;
        handle.mutate.cancel();
        assert.equal(handle.mutate.status().type, "cancelled");

        held.release();
        await h.settle();
        assert.equal(handle.mutate.status().type, "cancelled");
    });
});

// =============================================================================
// History
// =============================================================================

describe("RecordRuntime — history", () => {
    test("history() fetches once (none until loaded), then returns the chain, each commit of the binding's commit type", async () => {
        const { runtime, handle } = await newRuntime();
        // A commit e3 previews the arguments of, which the binding's commit type does not carry.
        handle.mutate.increment(3n);
        await h.settle();
        const key = recordChannelKey(h.workspace, ex.counter.name);
        const before = runtime.getKeyVersion(key);
        assert.equal(handle.history().type, "none");
        await h.settle();
        assert.ok(runtime.getKeyVersion(key) > before, "history loaded");
        assert.equal(handle.history().type, "some");
        assert.equal(handle.history().value!.length, 2, "the increment, and the initial state");
        assert.ok(isValueOf(handle.history().value![0], RecordCommitInfoType), "a RecordCommitInfo, and no more");
        assert.equal(h.requests("history").length, 1);
        // A second history() does not refetch.
        handle.history();
        await h.settle();
        assert.equal(h.requests("history").length, 1);
    });

    test("a committed mutation drops the history cache so the next history() refetches", async () => {
        const { handle } = await newRuntime();
        handle.history();
        await h.settle();
        assert.equal(h.requests("history").length, 1);

        handle.mutate.increment(1n);
        await h.settle();
        assert.equal(handle.mutate.status().type, "committed");
        // history cache dropped → next history() refetches.
        assert.equal(handle.history().type, "none");
        await h.settle();
        assert.equal(h.requests("history").length, 2);
        assert.equal(handle.history().value!.length, 2);
    });
});

// =============================================================================
// Tracking + scoping + lifecycle
// =============================================================================

describe("RecordRuntime — tracking, scoping, lifecycle", () => {
    test("mutate.* register the channel key while tracking", async () => {
        const { runtime, handle } = await newRuntime();
        runtime.enableTracking();
        handle.mutate.pending();
        handle.mutate.status();
        handle.mutate.error();
        const keys = runtime.disableTracking();
        assert.deepEqual([...keys.keys()], [recordChannelKey(h.workspace, ex.counter.name)]);
    });

    test("clear() drops state and the api; status throws until re-init", async () => {
        const { cache, runtime, handle } = await newRuntime();
        handle.mutate.increment(1n);
        await h.settle();
        assert.equal(handle.mutate.status().type, "committed");
        runtime.clear();
        assert.throws(() => handle.mutate.status(), /no workspace configured/);
        runtime.initialize(createDefaultRecordApi(h.e3.apiUrl, h.e3.repo, h.options), cache, h.workspace);
        assert.equal(handle.mutate.status().type, "idle");
    });

    test("calling a mutation without a workspace throws a clear error", () => {
        const runtime = new RecordRuntime();
        const handle = runtime.buildHandle(toEastTypeValue(CounterHandle), ex.counter.name) as unknown as Handle;
        assert.throws(() => handle.mutate.increment(1n), /no workspace configured/);
    });
});

// =============================================================================
// settledOf — what the cache holds of a record read whole, since its last answered write
// =============================================================================

describe("RecordRuntime — what it holds of a record read whole since a write was answered (#1599)", () => {
    const JOB_A = new SortedMap([["a", CUT]], compareFor(StringType));

    test("nothing until a write from here is answered; then nothing until a poll started since the answer has landed, and what the cache holds from then — its readers told, though a record put back exactly changes no byte to tell them of", async () => {
        const { runtime, cache, handle } = await jobsRuntime();
        const key = recordChannelKey(h.workspace, ex.jobs.name);
        assert.equal(runtime.settledOf(ex.jobs.name), undefined, "no write from here has been answered");
        const began = cache.read(h.workspace, ex.jobs.path);
        // The write is answered, and the poll it asks for is held on its way to e3.
        const polls = h.e3.hold((request) => request.kind === "status");
        const outcome = await handle.commit.patch("req-1", jobUpdate(CUT, { task: "Cut", qty: 5n }));
        assert.equal(outcome.type, "committed");
        await polls.holding;
        const settled = runtime.settledOf(ex.jobs.name);
        assert.notEqual(settled, undefined);
        // Read while tracking, the reader is run again as the channel and the record's dataset tell.
        runtime.enableTracking();
        assert.equal(settled!(), undefined, "the cache has not read the record since the answer: it holds it as before the write");
        assert.deepEqual([...runtime.disableTracking().keys()], [key]);
        assert.deepEqual(cache.read(h.workspace, ex.jobs.path), began);
        // Another session puts the job back exactly as it was, before the poll reads the record's status.
        await h.patch(ex.jobs, JOB_A);
        let told = 0;
        const stop = runtime.subscribe(key, () => { told++; });
        polls.release();
        await h.settle();
        stop();
        // The poll found the hash the cache holds: nothing fetched, no byte changed — and the channel told its readers.
        assert.deepEqual(settled!(), began, "the record as the cache holds it: read since the answer, as it stood before the write");
        assert.ok(told > 0, "the channel tells what reads it that the record was read since");
        assert.equal(handle.read().get("a")!.qty, CUT.qty);
    });

    test("a later write's answer starts the wait again: nothing until a poll started since that answer has landed", async () => {
        const { runtime, handle } = await jobsRuntime();
        await handle.commit.patch("req-1", jobUpdate(CUT, { task: "Cut", qty: 5n }));
        await h.settle();
        const settled = runtime.settledOf(ex.jobs.name)!;
        assert.equal(decodeBeast2For(JobsType)(settled()!).get("a")!.qty, 5n);
        const polls = h.e3.hold((request) => request.kind === "status");
        await handle.commit.patch("req-2", jobUpdate({ task: "Cut", qty: 5n }, { task: "Cut", qty: 6n }));
        await polls.holding;
        assert.equal(settled(), undefined, "the second write is answered, and nothing has read the record since");
        polls.release();
        await h.settle();
        assert.equal(decodeBeast2For(JobsType)(settled()!).get("a")!.qty, 6n);
    });

    test("nothing of a record the cache does not read whole — one read a page at a time — nor of a write that did not commit", async () => {
        // Not loaded whole: no poll reconciles its content.
        await h.patch(ex.jobs, JOB_A);
        const paged = await h.bindRecord(ex.jobs, JobsHandleType);
        const pagedHandle = paged.handle as unknown as JobsHandle;
        assert.equal((await pagedHandle.commit.patch("req-1", jobUpdate(CUT, { task: "Cut", qty: 5n }))).type, "committed");
        await h.settle();
        assert.equal(paged.runtime.settledOf(ex.jobs.name), undefined);
        // Read whole, a write another session's commit left stale: refused, and no answer to read since.
        const { runtime, handle } = await newRuntime(ex.jobs, JobsHandleType);
        const stale = await (handle as unknown as JobsHandle).commit.patch("req-2", jobUpdate(CUT, { task: "Cut", qty: 3n }));
        assert.equal(stale.type, "conflict");
        assert.equal(runtime.settledOf(ex.jobs.name), undefined);
    });
});

describe("RecordRuntime — whether a record read a page at a time has been read since a write was answered (#1599)", () => {
    test("nothing where no watch follows the record's hash; where one does, false from the answer until a poll started since has read the hash — its watcher told nothing, the record put back as it was — and its readers told", async () => {
        await h.patch(ex.jobs, new SortedMap([["a", CUT]], compareFor(StringType)));
        // Read a page at a time: nothing of the record is loaded whole.
        const { runtime, cache, handle } = await h.bindRecord(ex.jobs, JobsHandleType);
        const jobs = handle as unknown as JobsHandle;
        const key = recordChannelKey(h.workspace, ex.jobs.name);
        assert.equal((await jobs.commit.patch("req-0", jobUpdate(CUT, { task: "Cut", qty: 4n }))).type, "committed");
        assert.equal(runtime.followedOf(ex.jobs.name), undefined, "no watch follows its hash");
        // A paged source follows the record's hash.
        const heard: (string | null)[] = [];
        cache.watchHash(h.workspace, ex.jobs.path, (hash) => { heard.push(hash); });
        await h.settle();
        const polls = h.e3.hold((request) => request.kind === "status");
        assert.equal((await jobs.commit.patch("req-1", jobUpdate({ task: "Cut", qty: 4n }, { task: "Cut", qty: 5n }))).type, "committed");
        await polls.holding;
        const followed = runtime.followedOf(ex.jobs.name);
        assert.notEqual(followed, undefined);
        runtime.enableTracking();
        assert.equal(followed!(), false, "no poll started since the answer has read the record's hash");
        assert.deepEqual([...runtime.disableTracking().keys()], [key]);
        // Another session puts the job back exactly as it was before the poll reads the record's status.
        await h.patch(ex.jobs, new SortedMap([["a", { task: "Cut", qty: 4n }]], compareFor(StringType)));
        let told = 0;
        const stop = runtime.subscribe(key, () => { told++; });
        const before = heard.length;
        polls.release();
        await h.settle();
        stop();
        assert.deepEqual([followed!(), heard.length], [true, before], "read since the answer, the watcher told nothing: the hash is the one it held");
        assert.ok(told > 0, "the channel tells what reads it that the record was read since");
        // And no word of the record's content: it is not read whole.
        assert.equal(runtime.settledOf(ex.jobs.name), undefined);
    });
});

describe("RecordRuntime — records read again, as a bound function's answer asks (east-workspace#1622)", () => {
    test("records read again together are read by one poll — one mark before one refresh, which reads them all — and it settles once that poll has read every one", async () => {
        // Two records read whole, in one cache, each polled.
        await h.patch(ex.jobs, new SortedMap([["a", CUT]], compareFor(StringType)));
        const { runtime, cache } = await newRuntime();
        await cache.preload(h.workspace, ex.jobs.path);
        cache.setRefetchInterval(h.workspace, ex.jobs.path);
        await h.settle();
        const before = h.requests("status").length;
        // The poll held on its way to e3: neither record is read again until it lands.
        const polls = h.e3.hold((request) => request.kind === "status");
        let read = false;
        const reading = runtime.readAgain([ex.counter.name, ex.jobs.name]).then(() => { read = true; });
        await polls.holding;
        assert.equal(read, false, "nothing is read again while the poll is on its way");
        polls.release();
        await reading;
        await h.settle();
        // A mark and a refresh a record would have queued a second whole poll behind the first.
        assert.equal(h.requests("status").length, before + 1, "one poll, which read both");
    });

    test("records no poll reads — none read whole, none followed — settle at once, and start no poll", async () => {
        const { runtime } = await h.bindRecord(ex.jobs, JobsHandleType);
        const polls = h.requests("status").length;
        await runtime.readAgain([ex.jobs.name, ex.counter.name]);
        await h.settle();
        assert.equal(h.requests("status").length, polls);
    });
});

// =============================================================================
// history() — failed-fetch retry guard
// =============================================================================

describe("RecordRuntime — history retry guard", () => {
    test("a failing history fetch is not re-issued on every render", async () => {
        const { handle } = await newRuntime();
        h.e3.fail((request) => request.kind === "history", { status: 500, type: "internal", message: "the history is down" });
        // First read triggers a fetch that fails.
        assert.equal(handle.history().type, "none");
        await h.settle();
        assert.equal(h.requests("history").length, 1);
        // Subsequent reads must NOT re-issue while the failure stands.
        handle.history();
        handle.history();
        handle.history();
        await h.settle();
        assert.equal(h.requests("history").length, 1);
    });

    test("a commit clears the failed flag so history retries", async () => {
        const { handle } = await newRuntime();
        const recover = h.e3.fail((request) => request.kind === "history", { status: 500, type: "internal", message: "the history is down" });
        handle.history();
        await h.settle();
        assert.equal(h.requests("history").length, 1);
        // Recover, then commit a mutation — the commit drops the failed flag.
        recover();
        handle.mutate.increment(1n);
        await h.settle();
        assert.equal(handle.mutate.status().type, "committed");
        // Next read retries the now-recovered fetch.
        handle.history();
        await h.settle();
        assert.equal(h.requests("history").length, 2);
        assert.equal(handle.history().type, "some");
    });
});

// =============================================================================
// cancel() — clears the in-flight handle so start() doesn't drain it
// =============================================================================

describe("RecordRuntime — cancel clears inflight", () => {
    test("start() after cancel() launches without waiting on the cancelled mutation", async () => {
        const { handle } = await newRuntime();
        // Hold a mutation in flight, then cancel it: it is still held when the launch is asked for.
        const held = h.e3.hold(mutates("increment"));
        handle.mutate.increment(1n);
        await held.holding;
        handle.mutate.cancel();
        // start() must launch at once — if it still awaited the cancelled
        // mutation's inflight promise it would wait for the held write.
        handle.start();
        await h.settle();
        assert.equal(held.held, 1, "the cancelled write is still held");
        assert.equal(h.requests("dataflow").filter((request) => request.method === "POST").length, 1);
    });
});
