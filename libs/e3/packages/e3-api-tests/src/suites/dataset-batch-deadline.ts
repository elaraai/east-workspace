/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A dataset's batch reads under a host's deadline (#1836).
 *
 * A host whose requests have a time limit gives its batch reads a deadline
 * under it (e3-api-server's `DatasetRouteOptions.batchDeadlineMs`). A batch
 * that cannot read all it asks for by then answers before the host cuts it
 * off, keeping what it read where the server keeps decoded segments: a key
 * search answers 503 `timed_out`, and asked again reads on from what it kept;
 * a read of rows answers the rows of the first keys it reached, and a second
 * request reads the rest.
 *
 * Not one of `apiTestSuites`: it needs a host whose store answers slowly, and
 * which says how big a Dict a batch must read to pass its deadline once and
 * not twice ({@link BatchDeadlineHost}). Such a host registers it beside the
 * others.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { DictType, IntegerType, StringType, decodeBeast2For, encodeBeast2For, equalFor, printFor, some, variant } from '@elaraai/east';
import { datasetRowsType } from '@elaraai/e3-types';
import {
  ApiError,
  packageImport,
  workspaceCreate,
  workspaceDeploy,
  datasetFindKey,
  datasetFindKeys,
  datasetGetRows,
  datasetSet,
  type DatasetKeySearch,
  type RequestOptions,
} from '@elaraai/e3-api-client';

import type { TestContext } from '../context.js';
import type { TestSetup } from '../setup.js';
import { createTablePackageZip } from '../fixtures.js';

const PKG = 'batch-deadline-pkg';
const VERSION = '1.0.0';
const WS = 'batch-deadline-ws';
/** The table fixture's Dict, which the suite sets and reads. */
const lookupPath = [variant('field', 'inputs'), variant('field', 'lookup')];
const LookupType = DictType(StringType, IntegerType);

/** Every how many of the Dict's entries a batch names one: some ten a
 *  segment, so a batch reads every segment of the Dict. */
const STRIDE = 100;

const encodeLookup = encodeBeast2For(LookupType);
const RowsType = datasetRowsType(StringType, IntegerType);
const decodeRows = decodeBeast2For(RowsType);
const rowsEqual = equalFor(RowsType);
const printKey = printFor(StringType);

/** The key of entry `i`, in the Dict's order as `i` is. */
function keyOf(i: number): string {
  return `k-${String(i).padStart(7, '0')}`;
}

/** What a host that registers {@link datasetBatchDeadlineTests} says of itself. */
export interface BatchDeadlineHost {
  /**
   * How many entries the Dict the suite reads holds: enough that a batch
   * naming a key in each of its segments asks the store for more than it
   * answers by the batch's deadline, and few enough that it answers the rest
   * by a second request's.
   */
  readonly entries: number;
  /**
   * How long the host lets a request run before it cuts it off, in
   * milliseconds: every answer comes before it. The host sets its batches'
   * deadline under it, by what a batch takes to land the reads it started.
   */
  readonly limitMs: number;
}

/** A request's answer or failure, and how long it took. */
interface Timed<T> {
  ms: number;
  value?: T;
  error?: unknown;
}

/** Makes a request, and times it. */
async function timed<T>(request: () => Promise<T>): Promise<Timed<T>> {
  const start = performance.now();
  try {
    const value = await request();
    return { ms: performance.now() - start, value };
  } catch (error) {
    return { ms: performance.now() - start, error };
  }
}

/**
 * Register the batch-deadline tests: a key search and a read of rows, each
 * over a Dict the host's store answers too slowly to read whole by the
 * deadline it gives a batch.
 *
 * @param setup - Factory that creates a fresh test context per test
 * @param host - How big a Dict outruns the host's batch deadline, and the
 *   host's own time limit
 */
export function datasetBatchDeadlineTests(setup: TestSetup<TestContext>, host: BatchDeadlineHost): void {
  /** The entries a batch names: one in every {@link STRIDE}, from the first. */
  const named = Array.from({ length: Math.ceil(host.entries / STRIDE) }, (_, j) => j * STRIDE);

  /** A deployed Dict of the host's entries, each `keyOf(i)` holding `i`; the
   *  arguments a read of it starts with; and the caller's options, as the
   *  client makes a request and made once. */
  const withLookup = async (t: Parameters<TestSetup<TestContext>>[0]) => {
    const ctx = await setup(t);
    const opts = await ctx.opts();
    const zipPath = await createTablePackageZip(ctx.tempDir, PKG, VERSION);
    await packageImport(ctx.config.baseUrl, ctx.repoName, readFileSync(zipPath), opts);
    await workspaceCreate(ctx.config.baseUrl, ctx.repoName, WS, opts);
    await workspaceDeploy(ctx.config.baseUrl, ctx.repoName, WS, `${PKG}@${VERSION}`, opts);
    const base = [ctx.config.baseUrl, ctx.repoName, WS, lookupPath] as const;
    const lookup = new Map(Array.from({ length: host.entries }, (_, i) => [keyOf(i), BigInt(i)] as const));
    await datasetSet(...base, encodeLookup(lookup), opts);
    // The client asks a batch the host answered 503 again by itself: made
    // once, the suite sees each answer.
    const once: RequestOptions = { ...opts, retry: { attempts: 1 } };
    return { ctx, base, opts, once };
  };

  describe('dataset batch reads under a deadline', { concurrency: false }, () => {
    it('a key search that passes its deadline answers timed_out before the host\'s limit, and asked again reads on to the whole answer', async (t) => {
      const { base, opts, once } = await withLookup(t);
      const queries: DatasetKeySearch[] = named.map((i) => ({ key: printKey(keyOf(i)) }));

      const first = await timed(() => datasetFindKeys(...base, { queries }, once));
      assert.ok(first.error instanceof ApiError && first.error.code === 'timed_out',
        `a search that reads more than its deadline lets it answers timed_out, got ${first.error === undefined ? 'its answer' : String(first.error)}`);
      assert.ok(first.ms < host.limitMs, `before the host's limit of ${host.limitMs} ms: took ${Math.round(first.ms)} ms`);

      const again = await timed(() => datasetFindKeys(...base, { queries }, once));
      assert.ok(again.value !== undefined, `asked again, it reads on from what it kept, and answers: ${String(again.error)}`);
      assert.ok(again.ms < host.limitMs, `before the host's limit of ${host.limitMs} ms: took ${Math.round(again.ms)} ms`);
      const expected = [];
      for (const query of queries) {
        const { found, row, count } = await datasetFindKey(...base, query, opts);
        expected.push({ found, row, count });
      }
      assert.deepEqual(again.value.results, expected, 'each search answered as a search of it alone is');
    });

    it('a read of rows that passes its deadline answers the rows of the first keys before the host\'s limit, and a second request for the rest completes', async (t) => {
      const { base, once } = await withLookup(t);
      const keys = named.map((i) => printKey(keyOf(i)));

      const first = await timed(() => datasetGetRows(...base, { keys }, once));
      assert.ok(first.value !== undefined, `a read of rows answers the rows it reached: ${String(first.error)}`);
      assert.ok(first.ms < host.limitMs, `before the host's limit of ${host.limitMs} ms: took ${Math.round(first.ms)} ms`);
      const reached = first.value.count;
      assert.ok(reached > 0 && reached < keys.length, `the rows of the first keys, not of every key: ${reached} of ${keys.length}`);

      const rest = await timed(() => datasetGetRows(...base, { keys: keys.slice(reached) }, once));
      assert.ok(rest.value !== undefined, `the rest, asked for, is answered: ${String(rest.error)}`);
      assert.ok(rest.ms < host.limitMs, `before the host's limit of ${host.limitMs} ms: took ${Math.round(rest.ms)} ms`);
      assert.equal(rest.value.count, keys.length - reached, 'a second request reads the rest whole');
      const rows = [...decodeRows(first.value.data), ...decodeRows(rest.value.data)];
      assert.ok(rowsEqual(rows, named.map((i) => ({ key: keyOf(i), row: some(BigInt(i)), position: BigInt(i) }))),
        'between them, every key\'s row and its position, in the order asked');
    });

    it('a client asks a key search the host answered timed_out again by itself, and is answered whole', async (t) => {
      const { ctx, base, opts } = await withLookup(t);
      const queries: DatasetKeySearch[] = named.map((i) => ({ key: printKey(keyOf(i)) }));
      // Each answer the host gives the one call, as the client's requests reach it.
      const statuses: number[] = [];
      const counted: RequestOptions = {
        ...opts,
        fetch: async (input, init) => {
          const response = await ctx.fetch(input, init);
          statuses.push(response.status);
          return response;
        },
      };
      const answer = await datasetFindKeys(...base, { queries }, counted);
      assert.ok(statuses.length > 1 && statuses.slice(0, -1).every((status) => status === 503) && statuses[statuses.length - 1] === 200,
        `the host answered 503 first, and the client asked again until it answered: ${statuses.join(', ')}`);
      assert.equal(answer.results.length, queries.length);
      assert.ok(answer.results.every((result) => result.found), 'every key named is held');
    });
  });
}
