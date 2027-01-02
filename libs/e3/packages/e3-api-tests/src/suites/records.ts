/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Record mutation + history test suite.
 *
 * Exercises the record write path end-to-end against a real server and the
 * runner it runs a record's programs on: describe, deploy genesis, committed mutations (with the
 * state readable back), arity/unknown rejection, a reducer that aborts, and
 * the commit history, each commit with its arguments previewed.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { IntegerType, encodeBeast2For, decodeBeast2For, isTypeValueEqual, toEastTypeValue, variant, some, none } from '@elaraai/east';
import {
  packageImport,
  workspaceCreate,
  workspaceDeploy,
  datasetGet,
  workspaceRecordDescribe,
  workspaceRecordMutate,
  workspaceRecordMutations,
  workspaceRecordCompact,
  workspaceRecordHistory,
  ApiError,
} from '@elaraai/e3-api-client';

import type { TestContext } from '../context.js';
import type { TestSetup } from '../setup.js';
import { createRecordPackageZip } from '../fixtures.js';
import { MALFORMED_WORKSPACE_NAMES, refusedAsWorkspaceName } from '../assertions.js';

const PKG = 'record-test-pkg';
const VERSION = '1.0.0';
const WS = 'record-ws';

const encodeInt = encodeBeast2For(IntegerType);
const decodeInt = decodeBeast2For(IntegerType);
const counterPath = [variant('field', 'records'), variant('field', 'counter')];

/** Read the counter record's current state over the API. */
async function readCounter(ctx: TestContext): Promise<bigint> {
  const opts = await ctx.opts();
  const { data } = await datasetGet(ctx.config.baseUrl, ctx.repoName, WS, counterPath, opts);
  return decodeInt(data as Uint8Array);
}

export function recordTests(setup: TestSetup<TestContext>): void {
  const withRecords: TestSetup<TestContext> = async (t) => {
    const ctx = await setup(t);
    const opts = await ctx.opts();
    const zipPath = await createRecordPackageZip(ctx.tempDir, PKG, VERSION);
    await packageImport(ctx.config.baseUrl, ctx.repoName, readFileSync(zipPath), opts);
    await workspaceCreate(ctx.config.baseUrl, ctx.repoName, WS, opts);
    await workspaceDeploy(ctx.config.baseUrl, ctx.repoName, WS, `${PKG}@${VERSION}`, opts);
    return ctx;
  };

  describe('records', { concurrency: false }, () => {
    it('describe returns the record mutations', async (t) => {
      const ctx = await withRecords(t);
      const opts = await ctx.opts();

      const sig = await workspaceRecordDescribe(ctx.config.baseUrl, ctx.repoName, WS, 'counter', opts);
      assert.equal(sig.name, 'counter');
      const names = sig.mutations.map((m) => m.name).sort();
      assert.deepEqual(names, ['add_positive', 'increment']);
      assert.equal(sig.mutations.find((m) => m.name === 'increment')!.argTypes.length, 1);
    });

    it('deploy mints a $init genesis and the initial state', async (t) => {
      const ctx = await withRecords(t);
      const opts = await ctx.opts();

      assert.equal(await readCounter(ctx), 0n);
      const { commits } = await workspaceRecordHistory(ctx.config.baseUrl, ctx.repoName, WS, 'counter', undefined, opts);
      assert.equal(commits.length, 1);
      assert.equal(commits[0]!.mutation, '$init');
    });

    it('a committed mutation advances state and appends a commit', async (t) => {
      const ctx = await withRecords(t);
      const opts = await ctx.opts();

      const result = await workspaceRecordMutate(
        ctx.config.baseUrl, ctx.repoName, WS, 'counter', 'increment',
        { args: [encodeInt(5n)], actor: none, limits: none }, opts,
      );
      assert.equal(result.outcome.type, 'committed', `expected committed, got ${result.outcome.type}`);
      assert.equal(await readCounter(ctx), 5n);

      const { commits } = await workspaceRecordHistory(ctx.config.baseUrl, ctx.repoName, WS, 'counter', undefined, opts);
      assert.equal(commits.length, 2);
      assert.equal(commits[0]!.mutation, 'increment'); // newest first
    });

    it('history previews each commit\'s arguments: each one\'s own type, its size and its East text', async (t) => {
      const ctx = await withRecords(t);
      const opts = await ctx.opts();

      const five = encodeInt(5n);
      const result = await workspaceRecordMutate(
        ctx.config.baseUrl, ctx.repoName, WS, 'counter', 'increment',
        { args: [five], actor: none, limits: none }, opts,
      );
      assert.equal(result.outcome.type, 'committed', `expected committed, got ${result.outcome.type}`);

      const [increment, init] = (await workspaceRecordHistory(ctx.config.baseUrl, ctx.repoName, WS, 'counter', undefined, opts)).commits;
      assert.ok(increment!.args.type === 'some', 'a commit with arguments previews them');
      const [value] = increment!.args.value.values;
      assert.ok(isTypeValueEqual(value!.type, toEastTypeValue(IntegerType)), 'the argument\'s own type');
      assert.deepEqual([value!.bytes, value!.text, value!.truncated], [BigInt(five.length), '5', false]);
      assert.equal(init!.args.type, 'none', 'the $init commit has none');
    });

    it('rejects an arity mismatch without writing', async (t) => {
      const ctx = await withRecords(t);
      const opts = await ctx.opts();

      const result = await workspaceRecordMutate(
        ctx.config.baseUrl, ctx.repoName, WS, 'counter', 'increment',
        { args: [], actor: none, limits: none }, opts,
      );
      assert.equal(result.outcome.type, 'invalid');
      assert.equal(await readCounter(ctx), 0n);
    });

    it('an aborting reducer fails and writes nothing', async (t) => {
      const ctx = await withRecords(t);
      const opts = await ctx.opts();

      const result = await workspaceRecordMutate(
        ctx.config.baseUrl, ctx.repoName, WS, 'counter', 'add_positive',
        { args: [encodeInt(-5n)], actor: none, limits: none }, opts,
      );
      assert.equal(result.outcome.type, 'failed', `expected failed, got ${result.outcome.type}`);
      assert.equal(await readCounter(ctx), 0n);
      const { commits } = await workspaceRecordHistory(ctx.config.baseUrl, ctx.repoName, WS, 'counter', undefined, opts);
      assert.equal(commits.length, 1); // only $init
    });

    it('a mutation refuses a name no workspace can have as invalid_name of a workspace, before it takes a lock', async (t) => {
      const ctx = await setup(t);
      const opts = await ctx.opts();

      // Each is refused as a workspace's name: `bad:name` not as a lock's,
      // and `main#dataflow` without taking the lock a run of main's dataflow
      // holds.
      for (const [name, why] of MALFORMED_WORKSPACE_NAMES) {
        await assert.rejects(workspaceRecordMutate(
          ctx.config.baseUrl, ctx.repoName, name, 'counter', 'increment',
          { args: [encodeInt(1n)], actor: none, limits: none }, opts,
        ), refusedAsWorkspaceName(name, why));
      }
    });

    it('unknown mutation is invalid', async (t) => {
      const ctx = await withRecords(t);
      const opts = await ctx.opts();

      const result = await workspaceRecordMutate(
        ctx.config.baseUrl, ctx.repoName, WS, 'counter', 'nope',
        { args: [], actor: none, limits: none }, opts,
      );
      assert.equal(result.outcome.type, 'invalid');
    });

    it('compact resets history to a $compact root, state preserved', async (t) => {
      const ctx = await withRecords(t);
      const opts = await ctx.opts();

      await workspaceRecordMutate(
        ctx.config.baseUrl, ctx.repoName, WS, 'counter', 'increment',
        { args: [encodeInt(4n)], actor: none, limits: none }, opts,
      );
      assert.equal((await workspaceRecordHistory(ctx.config.baseUrl, ctx.repoName, WS, 'counter', undefined, opts)).commits.length, 2);

      const compacted = await workspaceRecordCompact(ctx.config.baseUrl, ctx.repoName, WS, 'counter', opts);
      assert.equal(compacted.outcome.type, 'committed', `expected committed, got ${compacted.outcome.type}`);

      const { commits } = await workspaceRecordHistory(ctx.config.baseUrl, ctx.repoName, WS, 'counter', undefined, opts);
      assert.equal(commits.length, 1);
      assert.equal(commits[0]!.mutation, '$compact');
      assert.equal(await readCounter(ctx), 4n); // state unchanged
    });

    // A page numbers its Saves, and asks what became of one whose answer was
    // lost. A record remembers on its ref, in its version vector, which of them
    // it has settled, so the contract is a backend's ref store's too: it must
    // hand back the vector it was given, whole, at every read.
    it('a page\'s Saves are applied once, however often they are sent and whatever is written between: each is answered as it ended, and one that the page gave up is never taken', async (t) => {
      const ctx = await withRecords(t);
      const opts = await ctx.opts();
      const page = '0123456789abcdef';
      const send = (request: Partial<Parameters<typeof workspaceRecordMutations>[4]>) => workspaceRecordMutations(
        ctx.config.baseUrl, ctx.repoName, WS, 'counter', { asks: [], close: false, from: none, saves: [], actor: none, limits: none, ...request }, opts,
      );
      const by = (n: bigint) => ({ mutation: 'increment', args: [encodeInt(n)] });
      const history = async () => (await workspaceRecordHistory(ctx.config.baseUrl, ctx.repoName, WS, 'counter', undefined, opts)).commits;

      const { heard } = await send({});
      const since = { begun: heard.begun, count: heard.count };
      const two = () => send({ from: some({ page, since, first: 1n }), saves: [by(5n), by(1n)] });
      assert.deepEqual((await two()).saves.map(({ type }) => type), ['committed', 'committed']);
      const latest = await workspaceRecordMutate(ctx.config.baseUrl, ctx.repoName, WS, 'counter', 'increment', { args: [encodeInt(1n)], actor: none, limits: none }, opts);
      if (latest.outcome.type !== 'committed') assert.fail(`expected committed, got ${latest.outcome.type}`);

      /** What each is answered: that it is in, and the state to read the record at, which is the one it holds now. */
      const inAt = (outcomes: Awaited<ReturnType<typeof send>>['saves'], stateHash: string) => assert.deepEqual(
        outcomes.map((outcome) => (outcome.type === 'committed' ? outcome.value.stateHash : outcome.type)), outcomes.map(() => stateHash));
      const again = await two();
      assert.equal(again.saves.length, 2);
      inAt(again.saves, latest.outcome.value.stateHash);
      assert.equal(await readCounter(ctx), 7n, 'nothing was applied twice');
      assert.equal((await history()).length, 4, 'and nothing was committed');

      // The page asks about both, and about a third that never came, which it gives up.
      const ask = { page, since, first: 1n, last: 3n };
      assert.deepEqual((await send({ asks: [ask] })).asks[0]!.map(({ type }) => type), ['committed', 'committed'], 'of the third nothing is said');
      assert.deepEqual((await send({ asks: [ask], close: true })).asks[0]!.map(({ type }) => type), ['committed', 'committed', 'not_saved']);
      assert.deepEqual((await send({ from: some({ page, since, first: 3n }), saves: [by(100n)] })).saves.map(({ type }) => type), ['not_saved'], 'it comes late');
      assert.equal(await readCounter(ctx), 7n);

      // A compaction cuts the commits from the chain. Its state holds their writes.
      const compacted = await workspaceRecordCompact(ctx.config.baseUrl, ctx.repoName, WS, 'counter', opts);
      if (compacted.outcome.type !== 'committed') assert.fail(`expected committed, got ${compacted.outcome.type}`);
      inAt((await two()).saves, compacted.outcome.value.stateHash);
      assert.equal(await readCounter(ctx), 7n, 'nothing was applied twice');
      assert.deepEqual((await history()).map((commit) => commit.mutation), ['$compact']);
    });

    // The compare-and-swap is the contract a remote backend (e.g. the cloud's
    // DynamoDB conditional write) must satisfy. Exercising it here — not only in
    // the local e3-core unit tests — is what keeps that backend honest: a broken
    // conditional write would surface as a lost update or a forked chain below.
    it('converges N concurrent mutations into a single linear chain with no lost updates', async (t) => {
      const ctx = await withRecords(t);
      const opts = await ctx.opts();

      const N = 5;
      const results = await Promise.all(
        Array.from({ length: N }, () => workspaceRecordMutate(
          ctx.config.baseUrl, ctx.repoName, WS, 'counter', 'increment',
          { args: [encodeInt(1n)], actor: none, limits: none }, opts,
        )),
      );
      assert.ok(results.every((r) => r.outcome.type === 'committed'),
        `every racing mutation must commit, got ${results.map((r) => r.outcome.type).join(',')}`);

      // No lost updates: every +1 landed.
      assert.equal(await readCounter(ctx), BigInt(N));

      // No forks: genesis + N commits, newest-first, each parent pointing at the
      // next commit's hash — a single unbroken chain.
      const { commits } = await workspaceRecordHistory(ctx.config.baseUrl, ctx.repoName, WS, 'counter', undefined, opts);
      assert.equal(commits.length, N + 1);
      assert.equal(commits[commits.length - 1]!.mutation, '$init');
      assert.equal(commits[commits.length - 1]!.parent.type, 'none');
      for (let i = 0; i < commits.length - 1; i++) {
        assert.equal(commits[i]!.parent.type, 'some');
        assert.equal((commits[i]!.parent as { value: string }).value, commits[i + 1]!.hash,
          'each commit links to its predecessor — no fork');
      }
    });

    // Records version by COMMIT hash, not state hash, so a mutation that leaves
    // the state byte-identical must still append a commit and advance the
    // version (otherwise a downstream consumer would miss the change — ABA).
    it('appends a commit even when the new state is identical (no ABA)', async (t) => {
      const ctx = await withRecords(t);
      const opts = await ctx.opts();

      const result = await workspaceRecordMutate(
        ctx.config.baseUrl, ctx.repoName, WS, 'counter', 'increment',
        { args: [encodeInt(0n)], actor: none, limits: none }, opts, // +0 → same state
      );
      assert.equal(result.outcome.type, 'committed');
      assert.equal(await readCounter(ctx), 0n); // state unchanged…

      const { commits } = await workspaceRecordHistory(ctx.config.baseUrl, ctx.repoName, WS, 'counter', undefined, opts);
      assert.equal(commits.length, 2); // …yet the chain advanced
      assert.equal(commits[0]!.mutation, 'increment');
      assert.notEqual(commits[0]!.hash, commits[1]!.hash);
    });

    it('records the actor: client-supplied when unauthenticated, forge-resistant when authenticated', async (t) => {
      const ctx = await withRecords(t);
      const opts = await ctx.opts();

      await workspaceRecordMutate(
        ctx.config.baseUrl, ctx.repoName, WS, 'counter', 'increment',
        { args: [encodeInt(1n)], actor: some('cli:bob'), limits: none }, opts,
      );
      await workspaceRecordMutate(
        ctx.config.baseUrl, ctx.repoName, WS, 'counter', 'increment',
        { args: [encodeInt(1n)], actor: none, limits: none }, opts,
      );

      // History is newest-first: commits[0] = the no-actor mutation,
      // commits[1] = the cli:bob mutation. Self-detect the server's auth mode
      // from the recorded actor so one suite verifies BOTH contracts against
      // either a local (unauthenticated) server or an authenticated deployment
      // (e.g. the cloud):
      //   - unauthenticated: a missing actor defaults to 'api' and a client-
      //     supplied actor is honoured;
      //   - authenticated: the server derives the actor from the verified
      //     identity ('auth:<principal>') and IGNORES the client-supplied actor,
      //     so the audit trail cannot be forged.
      const { commits } = await workspaceRecordHistory(ctx.config.baseUrl, ctx.repoName, WS, 'counter', undefined, opts);
      if (commits[0]!.actor.startsWith('auth:')) {
        assert.ok(
          commits[1]!.actor.startsWith('auth:'),
          `authenticated server must ignore the client-supplied actor (forge-resistant), got ${commits[1]!.actor}`,
        );
        assert.equal(commits[0]!.actor, commits[1]!.actor, 'both commits attributed to the same verified principal');
      } else {
        assert.equal(commits[0]!.actor, 'api'); // no actor → server default
        assert.equal(commits[1]!.actor, 'cli:bob'); // client actor honoured when unauthenticated
      }
    });

    it('pages history with a from cursor and a limit, and ends on an unknown cursor', async (t) => {
      const ctx = await withRecords(t);
      const opts = await ctx.opts();

      for (let i = 0; i < 3; i++) {
        await workspaceRecordMutate(
          ctx.config.baseUrl, ctx.repoName, WS, 'counter', 'increment',
          { args: [encodeInt(1n)], actor: none, limits: none }, opts,
        );
      }

      // Whole chain: genesis + 3.
      const all = (await workspaceRecordHistory(ctx.config.baseUrl, ctx.repoName, WS, 'counter', undefined, opts)).commits;
      assert.equal(all.length, 4);

      // First page of 2 (newest-first).
      const page1 = (await workspaceRecordHistory(ctx.config.baseUrl, ctx.repoName, WS, 'counter', 2, opts)).commits;
      assert.deepEqual(page1.map((c) => c.hash), all.slice(0, 2).map((c) => c.hash));

      // Resume from the 3rd commit's hash — a contiguous continuation.
      const page2 = (await workspaceRecordHistory(ctx.config.baseUrl, ctx.repoName, WS, 'counter', 2, opts, all[2]!.hash)).commits;
      assert.deepEqual(page2.map((c) => c.hash), all.slice(2).map((c) => c.hash));

      // An unknown cursor terminates the walk gracefully (empty, not an error).
      const unknown = (await workspaceRecordHistory(ctx.config.baseUrl, ctx.repoName, WS, 'counter', undefined, opts, 'f'.repeat(64))).commits;
      assert.equal(unknown.length, 0);
    });

    it('refuses a history limit that is not a positive integer with bad_request, rather than serving the whole chain', async (t) => {
      const ctx = await withRecords(t);
      const opts = await ctx.opts();

      // The client sends a number as it prints
      for (const limit of [0, -1, 1.5, NaN]) {
        await assert.rejects(workspaceRecordHistory(ctx.config.baseUrl, ctx.repoName, WS, 'counter', limit, opts), (err: unknown) => {
          assert.ok(err instanceof ApiError, `Expected ApiError, got ${String(err)}`);
          assert.equal(err.code, 'bad_request');
          assert.equal(err.details, `limit must be a positive integer, got "${String(limit)}"`);
          return true;
        });
      }
    });
  });
}
