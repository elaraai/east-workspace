/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Regression suite for Layer 1 `e3-core` record engine P0/P1 fixes:
 * - `writeDelta` fast-path requires `resolved.indexes.size === 0` (crashed-deploy guard)
 * - `recordSystemCommit` caches reconciled index builds across CAS retries
 * - a delta of thousands of changes that land in one segment is applied as the store writes the value after
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  DictType, East, IntegerType, SetType, SortedMap, SortedSet, StringType, StructType,
  compareFor, encodeBeast2For, none, toEastTypeValue, variant, type EastType,
} from '@elaraai/east';
import { RecordSummaryTotalsType, encodeDatasetBlob, mutationDeltaType } from '@elaraai/e3-types';
import e3 from '@elaraai/e3';
import { InMemoryStorage, DatasetRefConflictError, type StorageBackend, type TaskRunner } from './index.js';
import { LocalStorage } from './storage/local/index.js';
import { LocalTaskRunner } from './execution/LocalTaskRunner.js';
import { packageImport } from './package-files.js';
import { workspaceCreate } from './workspaces.js';
import { workspaceDeploy } from './workspace-files.js';
import { plainState, readRecordState, writeRecordState } from './record-state.js';
import { recordLayDraft, recordMutate, recordSystemCommit } from './records.js';
import type { MutationTargets } from './execution/interfaces.js';
import { DeltaConflictError } from './record-apply.js';
import { totalsMoved } from './record-delta-programs.js';
import { appliedDelta, executePatch } from './record-launch.js';
import { launchedDelta } from './verify/delta-model.js';
import { InProcessUnitRunner } from './verify/sim-runner.js';
import { createTestRepo, removeTestRepo } from './test-helpers.js';

const REPO = 'engine-p0s';
const WS = 'main';

const RowType = StructType({ owner: StringType, score: IntegerType });
const StateType = DictType(StringType, RowType);

async function deployBundle(storage: StorageBackend, repo: string, runner: TaskRunner, pkg: ReturnType<typeof e3.package>, ws = WS): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e3-core-p0-'));
  try {
    const zip = path.join(dir, 'pkg.zip');
    await e3.export(pkg, zip);
    await packageImport(storage, repo, zip);
    await workspaceCreate(storage, repo, ws);
    await workspaceDeploy(storage, repo, ws, pkg.name, pkg.version, { runner });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe('e3-core record engine P0s', () => {
  describe('writeDelta fast-path crashed-deploy guard', () => {
    it('does not bypass the mutation program when the package declares an index missing from stored state', async () => {
      const repo = createTestRepo();
      const storage = new LocalStorage(path.dirname(repo));
      const runner = new LocalTaskRunner(repo);
      try {
        const rec = e3.record('items', StateType, {
          initial: new Map([['a', { owner: 'alice', score: 1n }]]),
          indexes: (idx) => ({ by_owner: idx.on(['owner']) }),
          mutations: (mut) => ({ patch: mut.patch() }),
        });
        await deployBundle(storage, repo, runner, e3.package('crashed-deploy', '1.0.0', rec));

        // Simulate a deploy crash between commitDeployRecords and commitDeployIndexes:
        // the package declares `by_owner`, but the record's stored state has no indexes yet.
        const ref = await storage.datasets.read(repo, WS, 'records/items');
        assert.ok(ref && ref.type === 'value');
        const state = await readRecordState(storage, repo, ref.value.hash);
        if (state.kind === 'composite') assert.fail('expected plain record state');
        const unindexedStateHash = await writeRecordState(storage, repo, plainState(state.primary));
        await storage.datasets.write(repo, WS, 'records/items', variant('value', {
          hash: unindexedStateHash,
          versions: ref.value.versions,
        }));

        // 1. A patch mutating indexed field `owner` must NOT silently commit without `by_owner`.
        const diff = East.compile(East.patchesFor(StateType).diff, []) as (a: unknown, b: unknown) => unknown;
        const patchArg = encodeBeast2For(East.patchesFor(StateType).patchType)(
          diff(
            new SortedMap([['a', { owner: 'alice', score: 1n }]]),
            new SortedMap([['a', { owner: 'bob', score: 2n }]]),
          ),
        );
        await assert.rejects(
          () => recordMutate(storage, runner, repo, WS, 'items', 'patch', [patchArg], { actor: 'test' }),
          /missing deployed index 'by_owner'/,
        );

        // 2. Even a zero-index-op patch (changing non-indexed `score` only) must reject when `by_owner` is missing.
        const scoreOnlyPatch = encodeBeast2For(East.patchesFor(StateType).patchType)(
          diff(
            new SortedMap([['a', { owner: 'alice', score: 1n }]]),
            new SortedMap([['a', { owner: 'alice', score: 99n }]]),
          ),
        );
        await assert.rejects(
          () => recordMutate(storage, runner, repo, WS, 'items', 'patch', [scoreOnlyPatch], { actor: 'test' }),
          /missing deployed index 'by_owner'/,
        );

        // 3. Stale index hash drift must reject before running any mutation program.
        const origByOwner = state.indexes.get('by_owner')!;
        const driftedStateHash = await writeRecordState(storage, repo, {
          ...state,
          indexes: new Map([['by_owner', { ...origByOwner, index: '0'.repeat(64) }]]),
        });
        await storage.datasets.write(repo, WS, 'records/items', variant('value', {
          hash: driftedStateHash,
          versions: ref.value.versions,
        }));
        await assert.rejects(
          () => recordMutate(storage, runner, repo, WS, 'items', 'patch', [scoreOnlyPatch], { actor: 'test' }),
          /does not match the deployed package declaration/,
        );

        // 4. Leftover dropped index still present in stored state must reject.
        const extraIndexStateHash = await writeRecordState(storage, repo, {
          ...state,
          indexes: new Map([
            ['by_owner', origByOwner],
            ['dropped_idx', origByOwner],
          ]),
        });
        await storage.datasets.write(repo, WS, 'records/items', variant('value', {
          hash: extraIndexStateHash,
          versions: ref.value.versions,
        }));
        await assert.rejects(
          () => recordMutate(storage, runner, repo, WS, 'items', 'patch', [scoreOnlyPatch], { actor: 'test' }),
          /still carries dropped index 'dropped_idx'/,
        );

        // 5. recordLayDraft with declaredIndexes rejects missing index before running fast-path.
        await assert.rejects(
          () => recordLayDraft(
            storage, runner, repo,
            plainState(state.primary),
            { mutation: '0'.repeat(64), args: [scoreOnlyPatch] },
            { timeoutMs: 5000, maxLogBytes: 4096, declaredIndexes: new Map([['by_owner', origByOwner.index]]) },
          ),
          /missing deployed index 'by_owner'/,
        );

        // Confirm none of the rejected writes committed over extraIndexStateHash.
        const afterRef = await storage.datasets.read(repo, WS, 'records/items');
        assert.ok(afterRef && afterRef.type === 'value');
        assert.equal(afterRef.value.hash, extraIndexStateHash);
      } finally {
        removeTestRepo(repo);
      }
    });
  });

  describe('recordSystemCommit CAS retry index-build caching', () => {
    it('reuses reconciled index builds across CAS retries instead of rebuilding on each attempt', async () => {
      const repo = createTestRepo();
      const base = new LocalStorage(path.dirname(repo));
      const baseRunner = new LocalTaskRunner(repo);
      try {
        const rec = e3.record('items', StateType, {
          initial: new Map([['a', { owner: 'alice', score: 1n }]]),
          indexes: (idx) => ({ by_owner: idx.on(['owner']) }),
          mutations: (mut) => ({ patch: mut.patch() }),
        });
        await deployBundle(base, repo, baseRunner, e3.package('cas-cache', '1.0.0', rec));

        // Create an unindexed state matching the primary so $restore must build `by_owner`.
        const headRef = await base.datasets.read(repo, WS, 'records/items');
        assert.ok(headRef && headRef.type === 'value');
        const headState = await readRecordState(base, repo, headRef.value.hash);
        const unindexedTarget = await writeRecordState(base, repo, plainState(headState.primary));

        // Count index build executions via Proxy, and inject 2 CAS conflicts on `datasets.writeIf`.
        let runnerCalls = 0;
        const countingRunner = new Proxy(baseRunner, {
          get(target, prop, receiver) {
            if (prop === 'execute' || prop === 'executeUnit') {
              return (...args: unknown[]) => {
                runnerCalls++;
                return (target[prop] as (...a: unknown[]) => unknown)(...args);
              };
            }
            const value = Reflect.get(target, prop, receiver) as unknown;
            return typeof value === 'function' ? value.bind(target) : value;
          },
        });
        let conflictsLeft = 2;
        const conflictingDatasets = new Proxy(base.datasets, {
          get(target, prop, receiver) {
            if (prop === 'writeIf') {
              return async (r: string, w: string, p: string, val: Parameters<typeof target.writeIf>[3], expected: string | null) => {
                if (p === 'records/items' && conflictsLeft > 0) {
                  conflictsLeft--;
                  throw new DatasetRefConflictError(w, p, expected, 'simulated-concurrent-rev');
                }
                return target.writeIf(r, w, p, val, expected);
              };
            }
            const value = Reflect.get(target, prop, receiver) as unknown;
            return typeof value === 'function' ? value.bind(target) : value;
          },
        });
        const conflictingStorage = new Proxy(base, {
          get(target, prop, receiver) {
            if (prop === 'datasets') return conflictingDatasets;
            const value = Reflect.get(target, prop, receiver) as unknown;
            return typeof value === 'function' ? value.bind(target) : value;
          },
        });

        const outcome = await recordSystemCommit(conflictingStorage, countingRunner, repo, WS, 'items', {
          name: '$restore',
          target: { state: unindexedTarget, applied: [] },
          actor: 'test',
        });
        assert.equal(outcome.kind, 'committed');
        assert.equal(conflictsLeft, 0, 'both simulated CAS conflicts occurred');
        assert.equal(runnerCalls, 1, 'index build ran once and was cached across both CAS retries');
      } finally {
        removeTestRepo(repo);
      }
    });
  });

  describe('a delta of thousands of changes that land in one segment', () => {
    const storeBlob = async (storage: StorageBackend, type: Parameters<typeof encodeDatasetBlob>[0], value: unknown): Promise<string> => {
      const bytes = await encodeDatasetBlob(type, value, (objs) => storage.objects.writeMany(REPO, objs));
      return storage.objects.write(REPO, bytes);
    };

    /** A change of a collection: its key, and its op. */
    type Op = readonly [key: unknown, op: variant];

    /** Applies changes to a stored collection by a launch, and answers the
     *  manifest it leaves. */
    async function applied(storage: StorageBackend, collectionType: DictType<StringType, EastType> | SetType<StringType>, base: string, ops: readonly Op[]): Promise<string> {
      const type = mutationDeltaType([{ name: 'primary', keyType: StringType, collectionType }]);
      const compare = compareFor(toEastTypeValue(type.key)) as (a: unknown, b: unknown) => -1 | 0 | 1;
      const targets: Extract<MutationTargets, { kind: 'plain' }> = { kind: 'plain', targets: new Map([['primary', base]]), indexes: new Map() };
      const change = await storeBlob(storage, type, new SortedMap<unknown, unknown>(ops.map(([key, op]) => [variant('primary', key), variant('primary', op)]), compare));
      return appliedDelta(targets, await launchedDelta(storage, REPO, targets, change)).targets.get('primary')!;
    }

    /** Adds to a stored summary's totals by a task, and answers the manifest it
     *  leaves: what is added is what one source's totals came to from none. */
    async function added(storage: StorageBackend, base: string, changes: SortedMap<string, { count: bigint; ms: bigint }>): Promise<string> {
      const SumT = DictType(StringType, RecordSummaryTotalsType);
      const program = totalsMoved(toEastTypeValue(SumT));
      const { execution } = await executePatch(storage, new InProcessUnitRunner({ repo: REPO }), REPO, program,
        [base, await storeBlob(storage, SumT, new SortedMap()), await storeBlob(storage, SumT, changes), program.encodeBounds({ from: none, to: none })]);
      assert.equal(execution.state, 'success', execution.error ?? '');
      return execution.outputHash!;
    }

    it('bulk-inserts 10,000 rows into an empty Dict target matching canonical encodeDatasetBlob hash', async () => {
      const storage = new InMemoryStorage();
      const T = DictType(StringType, IntegerType);
      const emptyHash = await storeBlob(storage, T, new SortedMap());

      const expected = new SortedMap<string, bigint>();
      const ops: Op[] = [];
      for (let i = 0; i < 10_000; i++) {
        const k = `k-${String(i).padStart(5, '0')}`;
        const v = BigInt(i);
        expected.set(k, v);
        ops.push([k, variant('insert', v)]);
      }
      assert.equal(await applied(storage, T, emptyHash, ops), await storeBlob(storage, T, expected));
    });

    it('applies interleaved inserts, updates, and deletes inside a single existing Dict segment with untouched neighbors', async () => {
      const storage = new InMemoryStorage();
      const T = DictType(StringType, IntegerType);
      const diffInt = East.compile(East.patchesFor(IntegerType).diff, []) as (a: bigint, b: bigint) => unknown;

      // Seed enough rows across multiple segments so there are untouched segments before and after.
      const initial = new SortedMap<string, bigint>();
      for (let i = 0; i < 2000; i++) {
        initial.set(`a-${String(i).padStart(5, '0')}`, BigInt(i));
        initial.set(`z-${String(i).padStart(5, '0')}`, BigInt(i));
      }
      // Put a few keys in the middle segment where 9,000 ops will land.
      initial.set('m-00000', 1n);
      initial.set('m-04500', 2n);
      initial.set('m-08999', 3n);
      const initialHash = await storeBlob(storage, T, initial);

      const expected = new SortedMap(initial);
      const ops: Op[] = [];
      for (let i = 0; i < 9_000; i++) {
        const k = `m-${String(i).padStart(5, '0')}`;
        if (i === 0) {
          expected.set(k, 100n);
          ops.push([k, variant('update', diffInt(1n, 100n))]);
        } else if (i === 4500) {
          expected.delete(k);
          ops.push([k, variant('delete', 2n)]);
        } else if (i === 8999) {
          expected.set(k, 300n);
          ops.push([k, variant('update', diffInt(3n, 300n))]);
        } else {
          expected.set(k, BigInt(i));
          ops.push([k, variant('insert', BigInt(i))]);
        }
      }
      assert.equal(await applied(storage, T, initialHash, ops), await storeBlob(storage, T, expected));
    });

    it('applies them to a Set and to a summary, matching the canonical door', async () => {
      const storage = new InMemoryStorage();

      // Set target
      const S = SetType(StringType);
      const initialSet = new SortedSet<string>(['s-00000', 's-05000', 's-09999']);
      const initialSetHash = await storeBlob(storage, S, initialSet);
      const expectedSet = new SortedSet<string>(initialSet);
      const setOps: Op[] = [];
      for (let i = 0; i < 9_000; i++) {
        const k = `s-${String(i).padStart(5, '0')}`;
        if (i === 0 || i === 5000) {
          expectedSet.delete(k);
          setOps.push([k, variant('delete', null)]);
        } else {
          expectedSet.add(k);
          setOps.push([k, variant('insert', null)]);
        }
      }
      assert.equal(await applied(storage, S, initialSetHash, setOps), await storeBlob(storage, S, expectedSet));

      // Summary target
      const SumT = DictType(StringType, RecordSummaryTotalsType);
      const initialSum = new SortedMap<string, { count: bigint; ms: bigint }>([
        ['t-00000', { count: 2n, ms: 20n }],
        ['t-05000', { count: 1n, ms: 10n }],
      ]);
      const initialSumHash = await storeBlob(storage, SumT, initialSum);
      const expectedSum = new SortedMap(initialSum);
      const changes = new SortedMap<string, { count: bigint; ms: bigint }>();
      for (let i = 0; i < 9_000; i++) {
        const k = `t-${String(i).padStart(5, '0')}`;
        if (i === 0) {
          expectedSum.set(k, { count: 3n, ms: 35n });
          changes.set(k, { count: 1n, ms: 15n });
        } else if (i === 5000) {
          expectedSum.delete(k);
          changes.set(k, { count: -1n, ms: -10n });
        } else {
          expectedSum.set(k, { count: 1n, ms: 5n });
          changes.set(k, { count: 1n, ms: 5n });
        }
      }
      assert.equal(await added(storage, initialSumHash, changes), await storeBlob(storage, SumT, expectedSum));
    });

    it('applies inserts ahead of a large existing segment tail cleanly', async () => {
      const storage = new InMemoryStorage();
      const T = DictType(StringType, IntegerType);
      // 1,500 existing tail keys inside segment 0, with 9,000 keys prepended before them.
      const initial = new SortedMap<string, bigint>();
      for (let i = 0; i < 1_500; i++) {
        initial.set(`z-${String(i).padStart(5, '0')}`, BigInt(i));
      }
      const initialHash = await storeBlob(storage, T, initial);
      const expected = new SortedMap(initial);
      const ops: Op[] = [];
      for (let i = 0; i < 9_000; i++) {
        const k = `a-${String(i).padStart(5, '0')}`;
        expected.set(k, BigInt(i));
        ops.push([k, variant('insert', BigInt(i))]);
      }
      assert.equal(await applied(storage, T, initialHash, ops), await storeBlob(storage, T, expected));
    });

    it('is refused as a conflict by one change among them that is stale', async () => {
      const storage = new InMemoryStorage();
      const T = DictType(StringType, IntegerType);
      const initialHash = await storeBlob(storage, T, new SortedMap([['k-05000', 1n]]));
      const ops: Op[] = [];
      for (let i = 0; i < 6_000; i++) {
        const k = `k-${String(i).padStart(5, '0')}`;
        // One of them is held already
        ops.push([k, variant('insert', BigInt(i))]);
      }
      await assert.rejects(
        () => applied(storage, T, initialHash, ops),
        (err: unknown) => err instanceof DeltaConflictError && /^primary: Cannot insert key "k-05000" - /.test(err.message),
      );
    });
  });
});
