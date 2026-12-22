/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Tests for the 3-stage composite record external load engine (`record-load.ts`):
 * - `encodeFeedSlot` / `decodeFeedSlot` canonical round-trip (special chars, keypaths, empty)
 * - `source.loadDiff` (`replace`) small-delivery `deltaIr` fast path (inserts, updates, deletes,
 *   entry & summary indexes, Tier 3 `verifyRecord` equivalence)
 * - `source.load` (`patch`) small-delivery `deltaIr` fast path (incremental upsert/delete via `current`)
 * - Bounded-RAM 3-stage pipeline (`partition: { by: [] }` with `cut_case` on `patch` & `none` on `replace`)
 * - Content-identical no-op load (zero new commit, `$load.<src>*` & `$pending` updated)
 * - `recordAdvanceLoadFeed` lightweight slot bump without double-applying `patch`
 * - Concurrent `own` mutation + `erp` load CAS reconciliation (entry + summary `merged` + Tier 3 verify)
 * - `handedBack` propagation & refusals (delivery type mismatch, invalid actor, missing/non-load source)
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import {
  ArrayType,
  DateTimeType,
  DictType,
  IntegerType,
  OptionType,
  PatchType,
  SortedMap,
  StringType,
  StructType,
  compareFor,
  diffFor,
  encodeBeast2For,
  equalFor,
  none,
  some,
  variant,
  type ValueTypeOf,
} from '@elaraai/east';
import e3 from '@elaraai/e3';
import { LocalStorage } from './storage/local/index.js';
import { LocalTaskRunner } from './execution/LocalTaskRunner.js';
import { packageImport } from './package-files.js';
import { workspaceCreate } from './workspaces.js';
import { workspaceDeploy } from './workspace-files.js';
import { readRecordState, recordHistory, recordMutate } from './records.js';
import { recordAdvanceLoadFeed, recordLoad, recordLoadOutcomeToState, recordLoadSubmit } from './record-load.js';
import {
  LOAD_PENDING_SLOT,
  decodeFeedSlot,
  encodeFeedSlot,
  loadCommitSlot,
  loadExecutionSlot,
  loadFeedSlot,
  loadIdSlot,
  loadSourceSlot,
} from './record-load-slots.js';
import { executionFindCurrent } from './executions.js';
import { repoGc } from './gc.js';
import { InProcessRecordLoadDispatch } from './transfer/in-process-loads.js';
import { nextUuidv7, uuidv7 } from './uuid.js';
import { verifyRecord } from './record-verify.js';
import { datasetWrite, workspaceGetDataset } from './trees.js';
import { createTempDir, createTestRepo, removeTempDir, removeTestRepo } from './test-helpers.js';

const JobRow = StructType({
  status: StringType,
  hours: IntegerType,
  start: OptionType(DateTimeType),
  end: OptionType(DateTimeType),
});
type JobRowVal = ValueTypeOf<typeof JobRow>;

const ErpRow = StructType({
  id: StringType,
  status: StringType,
  hours: IntegerType,
  remove: IntegerType, // 1 = delete (for patch mode)
});
type ErpRowVal = ValueTypeOf<typeof ErpRow>;

const DAY_0 = new Date('2026-06-01T00:00:00.000Z');
const DAY_0_END = new Date('2026-06-01T08:00:00.000Z');

function job(status: string, hours: bigint): JobRowVal {
  return { status, hours, start: some(DAY_0), end: some(DAY_0_END) };
}

describe('recordLoad 3-stage composite load engine', () => {
  let repo: string;
  let tempDir: string;
  let storage: LocalStorage;
  let runner: LocalTaskRunner;

  before(() => {
    repo = createTestRepo();
    tempDir = createTempDir();
    storage = new LocalStorage(dirname(repo));
    runner = new LocalTaskRunner(repo);
  });

  after(() => {
    removeTestRepo(repo);
    removeTempDir(tempDir);
  });

  it('encodeFeedSlot / decodeFeedSlot round-trips canonically across special characters and empty maps', () => {
    assert.equal(encodeFeedSlot(new Map()), '');
    assert.equal(decodeFeedSlot(undefined).size, 0);
    assert.equal(decodeFeedSlot('').size, 0);

    const input = new Map<string, string>([
      ['.inputs.z_feed', 'b'.repeat(64)],
      ['.inputs."a=b&c,d"', 'a'.repeat(64)],
      ['.records.upstream', 'c'.repeat(64)],
    ]);
    const encoded = encodeFeedSlot(input);
    // Deterministic regardless of insertion order
    const reversed = encodeFeedSlot(new Map([...input.entries()].reverse()));
    assert.equal(encoded, reversed);
    const decoded = decodeFeedSlot(encoded);
    assert.deepEqual([...decoded.entries()], [...input.entries()].sort(([a], [b]) => compareFor(StringType)(a, b)));
  });

  it('runs small-delivery replace (loadDiff) and patch (load) paths, no-op slot updates, and Tier 3 verifyRecord', async () => {
    const DeliveryArray = ArrayType(ErpRow);
    const jobs = e3.recordComposite('jobs', JobRow, {
      sources: (source) => ({
        erp: source.loadDiff(StringType, DeliveryArray, ($, rows, emit) => {
          $.for(rows, ($, row) => {
            $(emit(row.id, {
              status: row.status,
              hours: row.hours,
              start: some(DAY_0),
              end: some(DAY_0_END),
            }));
          });
        }),
        wms: source.load(StringType, DeliveryArray, ($, rows, current, emit) => {
          $.for(rows, ($, row) => {
            $.if(row.remove.equal(1n), ($) => {
              $(emit.delete(row.id));
            }).else(($) => {
              const prevHours = $.let(0n);
              $.match(current.get(row.id), {
                some: ($, existing) => { $.assign(prevHours, existing.hours); },
                none: () => {},
              });
              $(emit.set(row.id, {
                status: row.status,
                hours: prevHours.add(row.hours),
                start: some(DAY_0),
                end: some(DAY_0_END),
              }));
            });
          });
        }),
        own: source.mutations(StringType),
      }),
      initial: {
        own: new Map([['o-1', job('draft', 3n)]]),
      },
      indexes: (index) => ({
        by_status: index.on(['status']),
        totals_by_status: index.totals({ on: ['status'], from: 'start', to: 'end', tile: 'day' }),
      }),
      mutations: (mutation) => ({
        patch: mutation.patch(),
      }),
    });

    const pkgZip = join(tempDir, 'load-basic.zip');
    await e3.export(e3.package('load_basic', '1.0.0', jobs), pkgZip);
    await packageImport(storage, repo, pkgZip);
    await workspaceCreate(storage, repo, 'ws-basic');
    await workspaceDeploy(storage, repo, 'ws-basic', 'load_basic', '1.0.0', { runner });

    // 1. Load 'erp' snapshot (replace)
    const erpDel1: ErpRowVal[] = [
      { id: 'e-1', status: 'open', hours: 5n, remove: 0n },
      { id: 'e-2', status: 'done', hours: 7n, remove: 0n },
    ];
    const erpHash1 = await datasetWrite(storage, repo, erpDel1, DeliveryArray);
    const feedVV1 = new Map([['.inputs.erp_raw', '1'.repeat(64)]]);
    const out1 = await recordLoad(storage, runner, repo, 'ws-basic', 'jobs', 'erp', erpHash1, {
      actor: 'test:erp-1',
      feedVV: feedVV1,
    });
    assert.equal(out1.kind, 'committed');
    const histAfter1 = await recordHistory(storage, repo, 'ws-basic', 'jobs');
    assert.equal(histAfter1[0]?.commit.mutation, '$load:erp');

    // Verify record ref slots & commit history
    const ref1 = await storage.datasets.read(repo, 'ws-basic', 'records/jobs');
    assert.ok(ref1?.type === 'value');
    assert.equal(ref1.value.versions.get(loadSourceSlot('erp')), erpHash1);
    assert.equal(ref1.value.versions.get(loadCommitSlot('erp')), out1.commitHash);
    assert.equal(ref1.value.versions.get(loadExecutionSlot('erp')), out1.executionId);
    assert.equal(ref1.value.versions.get(loadFeedSlot('erp')), encodeFeedSlot(feedVV1));

    // Tier 3 equivalence check
    const rep1 = await verifyRecord(storage, repo, 'ws-basic', 'jobs', { tier: 'equivalence' });
    assert.equal(rep1.ok, true, `verifyRecord failed: ${JSON.stringify(rep1.issues)}`);

    // 2. Content-identical no-op replace with a newer feedVV (e.g. reordered delivery -> same primary)
    const erpDel1Reordered: ErpRowVal[] = [
      { id: 'e-2', status: 'done', hours: 7n, remove: 0n },
      { id: 'e-1', status: 'open', hours: 5n, remove: 0n },
    ];
    const erpHash1Reordered = await datasetWrite(storage, repo, erpDel1Reordered, DeliveryArray);
    assert.notEqual(erpHash1Reordered, erpHash1);
    const feedVV2 = new Map([['.inputs.erp_raw', '2'.repeat(64)]]);
    const outNoop = await recordLoad(storage, runner, repo, 'ws-basic', 'jobs', 'erp', erpHash1Reordered, {
      actor: 'test:erp-noop',
      feedVV: feedVV2,
    });
    assert.equal(outNoop.kind, 'noop');
    assert.equal(outNoop.commitHash, out1.commitHash, 'no-op must not mint a new commit');
    const histAfterNoop = await recordHistory(storage, repo, 'ws-basic', 'jobs');
    assert.equal(histAfterNoop.length, histAfter1.length, `no-op must mint zero new commits (before=${histAfter1.map(h => h.commit.mutation).join(',')}, after=${histAfterNoop.map(h => h.commit.mutation).join(',')})`);
    const refNoop = await storage.datasets.read(repo, 'ws-basic', 'records/jobs');
    assert.ok(refNoop?.type === 'value');
    assert.equal(refNoop.value.versions.get(loadSourceSlot('erp')), erpHash1Reordered);
    assert.equal(refNoop.value.versions.get(loadFeedSlot('erp')), encodeFeedSlot(feedVV2));

    // 3. `recordAdvanceLoadFeed` advances only `$load.erp.feed` when deliveryHash matches
    const feedVV3 = new Map([['.inputs.erp_raw', '3'.repeat(64)]]);
    const advanced = await recordAdvanceLoadFeed(storage, repo, 'ws-basic', 'jobs', 'erp', erpHash1Reordered, feedVV3);
    assert.equal(advanced, true);
    const refAdv = await storage.datasets.read(repo, 'ws-basic', 'records/jobs');
    assert.ok(refAdv?.type === 'value');
    assert.equal(refAdv.value.versions.get(loadFeedSlot('erp')), encodeFeedSlot(feedVV3));
    assert.equal(await recordAdvanceLoadFeed(storage, repo, 'ws-basic', 'jobs', 'erp', '0'.repeat(64), feedVV3), false);

    // 4. Incremental `wms` patch load (inserts, then accumulates using `current.get`, then deletes)
    const wmsHash1 = await datasetWrite(storage, repo, [
      { id: 'w-1', status: 'open', hours: 4n, remove: 0n },
      { id: 'w-2', status: 'open', hours: 2n, remove: 0n },
    ], DeliveryArray);
    const wmsOut1 = await recordLoad(storage, runner, repo, 'ws-basic', 'jobs', 'wms', wmsHash1, { actor: 'test:wms-1' });
    assert.equal(wmsOut1.kind, 'committed');

    const wmsHash2 = await datasetWrite(storage, repo, [
      { id: 'w-1', status: 'open', hours: 6n, remove: 0n }, // 4 + 6 = 10
      { id: 'w-2', status: 'open', hours: 0n, remove: 1n }, // delete
    ], DeliveryArray);
    const wmsOut2 = await recordLoad(storage, runner, repo, 'ws-basic', 'jobs', 'wms', wmsHash2, { actor: 'test:wms-2' });
    assert.equal(wmsOut2.kind, 'committed');

    // Verify final primary contains untouched 'own', 'erp', and updated 'wms'
    const finalVal = await workspaceGetDataset(storage, repo, 'ws-basic', [variant('field', 'records'), variant('field', 'jobs')]) as SortedMap<unknown, JobRowVal>;
    const keyEq = equalFor(jobs.type.key);
    const getRow = (src: 'erp' | 'wms' | 'own', id: string): JobRowVal | undefined => {
      const target = variant(src, id);
      for (const [k, v] of finalVal) if (keyEq(k as never, target as never)) return v;
      return undefined;
    };
    assert.equal(finalVal.size, 4);
    assert.equal(getRow('own', 'o-1')?.hours, 3n);
    assert.equal(getRow('erp', 'e-1')?.hours, 5n);
    assert.equal(getRow('erp', 'e-2')?.hours, 7n);
    assert.equal(getRow('wms', 'w-1')?.hours, 10n);
    assert.equal(getRow('wms', 'w-2'), undefined);

    const rep2 = await verifyRecord(storage, repo, 'ws-basic', 'jobs', { tier: 'equivalence' });
    assert.equal(rep2.ok, true, `verifyRecord after wms patch failed: ${JSON.stringify(rep2.issues)}`);
    const finalRef = await storage.datasets.read(repo, 'ws-basic', 'records/jobs');
    assert.ok(finalRef?.type === 'value');
    assert.equal(finalRef.value.versions.get(LOAD_PENDING_SLOT), undefined);
  });

  it('runs bounded-RAM 3-stage pipeline with partitioned patch (cut_case) and replace (none) and reconciles concurrent own mutations', async () => {
    const DeliveryDict = DictType(StringType, StructType({ status: StringType, hours: IntegerType }));
    const jobs = e3.recordComposite('jobs_part', JobRow, {
      sources: (source) => ({
        erp: source.loadDiff(
          StringType,
          DeliveryDict,
          ($, rows, emit) => {
            $.for(rows, ($, row, id) => {
              $(emit(id, {
                status: row.status,
                hours: row.hours,
                start: some(DAY_0),
                end: some(DAY_0_END),
              }));
            });
          },
          { partition: { by: [] } },
        ),
        wms: source.load(
          StringType,
          DeliveryDict,
          ($, rows, current, emit) => {
            $.for(rows, ($, row, id) => {
              const prev = $.let(0n);
              $.match(current.get(id), {
                some: ($, r) => { $.assign(prev, r.hours); },
                none: () => {},
              });
              $(emit.set(id, {
                status: row.status,
                hours: prev.add(row.hours),
                start: some(DAY_0),
                end: some(DAY_0_END),
              }));
            });
          },
          { partition: { by: [] } },
        ),
        own: source.mutations(StringType),
      }),
      initial: {
        own: new Map([['o-0', job('open', 1n)]]),
      },
      indexes: (index) => ({
        by_status: index.on(['status']),
        totals_by_status: index.totals({ on: ['status'], from: 'start', to: 'end', tile: 'day' }),
      }),
      mutations: (mutation) => ({
        patch: mutation.patch(),
      }),
    });

    const pkgZip = join(tempDir, 'load-part.zip');
    await e3.export(e3.package('load_part', '1.0.0', jobs), pkgZip);
    await packageImport(storage, repo, pkgZip);
    await workspaceCreate(storage, repo, 'ws-part');
    await workspaceDeploy(storage, repo, 'ws-part', 'load_part', '1.0.0', { runner });

    const strCmp = compareFor(StringType);
    const makeDict = (prefix: string, count: number, hours: bigint) =>
      new SortedMap(
        Array.from({ length: count }, (_, i) => [
          `${prefix}-${String(i).padStart(4, '0')}`,
          { status: i % 2 === 0 ? 'open' : 'done', hours },
        ] as const),
        strCmp,
      );

    // 1. Partitioned 3-stage replace on 'erp'
    const erpHash = await datasetWrite(storage, repo, makeDict('e', 60, 2n), DeliveryDict);
    const erpOut = await recordLoad(storage, runner, repo, 'ws-part', 'jobs_part', 'erp', erpHash, { actor: 'test:part-erp' });
    assert.equal(erpOut.kind, 'committed');

    // 2. Partitioned 3-stage patch (cut_case) on 'wms' in two waves (second wave reads current wms via cut_case!)
    const wmsHash1 = await datasetWrite(storage, repo, makeDict('w', 40, 3n), DeliveryDict);
    const wmsOut1 = await recordLoad(storage, runner, repo, 'ws-part', 'jobs_part', 'wms', wmsHash1, { actor: 'test:part-wms-1' });
    assert.equal(wmsOut1.kind, 'committed');

    const wmsHash2 = await datasetWrite(storage, repo, makeDict('w', 20, 5n), DeliveryDict);
    const wmsOut2 = await recordLoad(storage, runner, repo, 'ws-part', 'jobs_part', 'wms', wmsHash2, { actor: 'test:part-wms-2' });
    assert.equal(wmsOut2.kind, 'committed');

    // 3. Concurrent `own` mutation + `erp` 3-stage load -> CAS reconciles both entry & summary indexes!
    const currentPrimary = await workspaceGetDataset(storage, repo, 'ws-part', [variant('field', 'records'), variant('field', 'jobs_part')]) as ValueTypeOf<typeof jobs.type>;
    const nextPrimary = new SortedMap(currentPrimary, compareFor(jobs.type.key));
    nextPrimary.set(variant('own', 'o-concurrent'), job('open', 99n));
    const patchBytes = encodeBeast2For(PatchType(jobs.type))(diffFor(jobs.type)(currentPrimary as never, nextPrimary as never));
    const erpHash2 = await datasetWrite(storage, repo, makeDict('e', 50, 4n), DeliveryDict);

    const [mutOut, loadOut] = await Promise.all([
      recordMutate(storage, runner, repo, 'ws-part', 'jobs_part', 'patch', [patchBytes], { actor: 'user:concurrent' }),
      recordLoad(storage, runner, repo, 'ws-part', 'jobs_part', 'erp', erpHash2, { actor: 'test:part-erp-concurrent' }),
    ]);
    assert.equal(mutOut.kind, 'committed');
    assert.equal(loadOut.kind, 'committed');

    const partRef = await storage.datasets.read(repo, 'ws-part', 'records/jobs_part');
    assert.ok(partRef?.type === 'value');
    const finalState = await readRecordState(storage, repo, partRef.value.hash);
    assert.equal(finalState.kind, 'composite');

    const finalVal = await workspaceGetDataset(storage, repo, 'ws-part', [variant('field', 'records'), variant('field', 'jobs_part')]) as SortedMap<unknown, JobRowVal>;
    // 50 erp + 40 wms + 2 own = 92 rows
    assert.equal(finalVal.size, 92);

    // Check w-0000 was accumulated (3 + 5 = 8) while w-0030 stayed 3
    const keyEq = equalFor(jobs.type.key);
    let w0Hours: bigint | undefined;
    let w30Hours: bigint | undefined;
    let ownConcurrentHours: bigint | undefined;
    for (const [k, v] of finalVal) {
      if (keyEq(k as never, variant('wms', 'w-0000') as never)) w0Hours = v.hours;
      if (keyEq(k as never, variant('wms', 'w-0030') as never)) w30Hours = v.hours;
      if (keyEq(k as never, variant('own', 'o-concurrent') as never)) ownConcurrentHours = v.hours;
    }
    assert.equal(w0Hours, 8n);
    assert.equal(w30Hours, 3n);
    assert.equal(ownConcurrentHours, 99n);

    const rep = await verifyRecord(storage, repo, 'ws-part', 'jobs_part', { tier: 'equivalence' });
    assert.equal(rep.ok, true, `Tier 3 verifyRecord failed after concurrent load + own mutation: ${JSON.stringify(rep.issues)}`);
  });

  it('propagates handed_back and refuses type mismatch, invalid actor, and non-load sources', async () => {
    const DeliveryArray = ArrayType(ErpRow);
    const jobs = e3.recordComposite('jobs_guard', JobRow, {
      sources: (source) => ({
        erp: source.loadDiff(StringType, DeliveryArray, ($, rows, emit) => {
          $.for(rows, ($, row) => {
            $(emit(row.id, { status: row.status, hours: row.hours, start: none, end: none }));
          });
        }),
        own: source.mutations(StringType),
      }),
      initial: { own: new Map() },
      mutations: (m) => ({ patch: m.patch() }),
    });
    const pkgZip = join(tempDir, 'load-guard.zip');
    await e3.export(e3.package('load_guard', '1.0.0', jobs), pkgZip);
    await packageImport(storage, repo, pkgZip);
    await workspaceCreate(storage, repo, 'ws-guard');
    await workspaceDeploy(storage, repo, 'ws-guard', 'load_guard', '1.0.0', { runner });

    const validHash = await datasetWrite(storage, repo, [{ id: 'a', status: 'open', hours: 1n, remove: 0n }], DeliveryArray);
    const wrongTypeHash = await datasetWrite(storage, repo, 42n, IntegerType);

    // Oversized actor (> 1 KiB)
    const badActor = await recordLoad(storage, runner, repo, 'ws-guard', 'jobs_guard', 'erp', validHash, {
      actor: 'x'.repeat(2048),
    });
    assert.equal(badActor.kind, 'invalid');

    // Type mismatch
    const badType = await recordLoad(storage, runner, repo, 'ws-guard', 'jobs_guard', 'erp', wrongTypeHash, {
      actor: 'test:guard',
    });
    assert.equal(badType.kind, 'invalid');
    assert.match(badType.message, /expected/i);

    // Mutations source (not external load)
    const badSrc = await recordLoad(storage, runner, repo, 'ws-guard', 'jobs_guard', 'own', validHash, {
      actor: 'test:guard',
    });
    assert.equal(badSrc.kind, 'invalid');
    assert.match(badSrc.message, /mutations source/i);

    // Handed back from runner
    const handingBackRunner = {
      execute: async () => ({
        state: 'failed' as const,
        cached: false,
        executionId: '01950000-0000-7000-8000-000000000001',
        handedBack: 'no-capacity',
      }),
    };
    const handed = await recordLoad(storage, handingBackRunner, repo, 'ws-guard', 'jobs_guard', 'erp', validHash, {
      actor: 'test:guard',
    });
    assert.deepEqual(handed, { kind: 'handed_back', reason: 'no-capacity' });
  });

  it('falls back seamlessly from delta fast path to 3-stage pipeline when emitted delta exceeds small-delivery threshold', async () => {
    // 1-row integer control delivery (`count = 4200`) passes small-delivery check,
    // emits 4,200 rows (> 4,096 small-delta cap) -> triggers `isSmallManifest(deltaRes.outputHash)`
    // fallback to the bounded-RAM 3-stage pipeline and passes Tier 3 verifyRecord!
    const jobs = e3.recordComposite('jobs_fallback', JobRow, {
      sources: (source) => ({
        erp: source.loadDiff(IntegerType, IntegerType, ($, count, emit) => {
          const i = $.let(0n);
          $.while(i.less(count), ($) => {
            $(emit(i, {
              status: 'open',
              hours: 1n,
              start: some(DAY_0),
              end: some(DAY_0_END),
            }));
            $.assign(i, i.add(1n));
          });
        }),
        own: source.mutations(StringType),
      }),
      initial: { own: new Map([['o-1', job('draft', 2n)]]) },
      indexes: (index) => ({
        by_status: index.on(['status']),
        totals: index.totals({ on: ['status'], from: 'start', to: 'end', tile: 'day' }),
      }),
      mutations: (m) => ({ patch: m.patch() }),
    });

    const pkgZip = join(tempDir, 'load-fallback.zip');
    await e3.export(e3.package('load_fallback', '1.0.0', jobs), pkgZip);
    await packageImport(storage, repo, pkgZip);
    await workspaceCreate(storage, repo, 'ws-fallback');
    await workspaceDeploy(storage, repo, 'ws-fallback', 'load_fallback', '1.0.0', { runner });

    const countHash = await datasetWrite(storage, repo, 4200n, IntegerType);
    const out = await recordLoad(storage, runner, repo, 'ws-fallback', 'jobs_fallback', 'erp', countHash, {
      actor: 'test:fallback',
    });
    assert.equal(out.kind, 'committed', `expected committed, got ${JSON.stringify(out)}`);

    const rep = await verifyRecord(storage, repo, 'ws-fallback', 'jobs_fallback', { tier: 'equivalence' });
    assert.equal(rep.ok, true, `Tier 3 verifyRecord failed after delta->3-stage fallback: ${JSON.stringify(rep.issues)}`);
    const finalVal = await workspaceGetDataset(storage, repo, 'ws-fallback', [variant('field', 'records'), variant('field', 'jobs_fallback')]) as SortedMap<unknown, JobRowVal>;
    assert.equal(finalVal.size, 4201);
  });

  it('fences stale-owner commits via record-level loadIdSlot and beforeCommit', async () => {
    const DeliveryArray = ArrayType(ErpRow);
    const jobs = e3.recordComposite('jobs_fence', JobRow, {
      sources: (source) => ({
        erp: source.loadDiff(StringType, DeliveryArray, ($, rows, emit) => {
          $.for(rows, ($, row) => {
            $(emit(row.id, {
              status: row.status,
              hours: row.hours,
              start: some(DAY_0),
              end: some(DAY_0_END),
            }));
          });
        }),
        own: source.mutations(StringType),
      }),
      initial: { own: new Map() },
      mutations: (m) => ({ patch: m.patch() }),
    });

    const pkgZip = join(tempDir, 'load-fence.zip');
    await e3.export(e3.package('load_fence', '1.0.0', jobs), pkgZip);
    await packageImport(storage, repo, pkgZip);
    await workspaceCreate(storage, repo, 'ws-fence');
    await workspaceDeploy(storage, repo, 'ws-fence', 'load_fence', '1.0.0', { runner });

    const d1 = await datasetWrite(storage, repo, [{ id: 'e1', status: 'first', hours: 1n, remove: 0n }], DeliveryArray);
    const d2 = await datasetWrite(storage, repo, [{ id: 'e1', status: 'second', hours: 2n, remove: 0n }], DeliveryArray);

    const olderId = uuidv7();
    const newerId = nextUuidv7(olderId)!;

    // Newer load commits first, stamping `$load.erp.loadId = newerId`.
    const newerOut = await recordLoad(storage, runner, repo, 'ws-fence', 'jobs_fence', 'erp', d2, {
      actor: 'test:fence',
      loadId: newerId,
      manual: true,
    });
    assert.equal(newerOut.kind, 'committed');
    const refAfterNewer = await storage.datasets.read(repo, 'ws-fence', 'records/jobs_fence');
    assert.ok(refAfterNewer?.type === 'value');
    assert.equal(refAfterNewer.value.versions.get(loadIdSlot('erp')), newerId);

    // Older load arriving late is fenced out before mutating the live record.
    const staleById = await recordLoad(storage, runner, repo, 'ws-fence', 'jobs_fence', 'erp', d1, {
      actor: 'test:fence',
      loadId: olderId,
      manual: true,
    });
    assert.equal(staleById.kind, 'fenced');

    // A load whose `beforeCommit` lease-fence returns false is also fenced out.
    const fencedByHook = await recordLoad(storage, runner, repo, 'ws-fence', 'jobs_fence', 'erp', d1, {
      actor: 'test:fence',
      loadId: nextUuidv7(newerId)!,
      manual: true,
      beforeCommit: () => Promise.resolve(false),
    });
    assert.equal(fencedByHook.kind, 'fenced');

    const finalVal = await workspaceGetDataset(storage, repo, 'ws-fence', [variant('field', 'records'), variant('field', 'jobs_fence')]) as SortedMap<unknown, JobRowVal>;
    assert.equal(finalVal.get(variant('erp', 'e1'))?.status, 'second', 'fenced loads must not overwrite newer committed state');
  });

  it('backs off without busy-spinning when another worker holds an active lease', async () => {
    const DeliveryArray = ArrayType(ErpRow);
    const jobs = e3.recordComposite('jobs_spin', JobRow, {
      sources: (source) => ({
        erp: source.loadDiff(StringType, DeliveryArray, ($, rows, emit) => {
          $.for(rows, ($, row) => {
            $(emit(row.id, { status: row.status, hours: row.hours, start: some(DAY_0), end: some(DAY_0_END) }));
          });
        }),
        own: source.mutations(StringType),
      }),
      initial: { own: new Map() },
      mutations: (m) => ({ patch: m.patch() }),
    });

    const pkgZip = join(tempDir, 'load-spin.zip');
    await e3.export(e3.package('load_spin', '1.0.0', jobs), pkgZip);
    await packageImport(storage, repo, pkgZip);
    await workspaceCreate(storage, repo, 'ws-spin');
    await workspaceDeploy(storage, repo, 'ws-spin', 'load_spin', '1.0.0', { runner });

    const d1 = await datasetWrite(storage, repo, [{ id: 'e1', status: 'ok', hours: 1n, remove: 0n }], DeliveryArray);
    const job1 = await recordLoadSubmit(storage, repo, 'ws-spin', 'jobs_spin', 'erp', d1, { actor: 'test:spin' });
    const job2 = await recordLoadSubmit(storage, repo, 'ws-spin', 'jobs_spin', 'erp', d1, { actor: 'test:spin' });

    // Claim job1 as a foreign worker with an active 60s lease.
    const claimed = await storage.loads.claimNext(repo, 'ws-spin', 'jobs_spin', 'erp', {
      owner: 'foreign-worker',
      leaseMs: 60_000,
      now: new Date(),
    });
    assert.equal(claimed?.id, job1.id);

    let claimCalls = 0;
    const origClaim = storage.loads.claimNext.bind(storage.loads);
    storage.loads.claimNext = async (...args) => {
      claimCalls++;
      return origClaim(...args);
    };
    const dispatch = new InProcessRecordLoadDispatch({ storage, getRunner: () => runner });
    try {
      await dispatch.execute(repo, 'ws-spin', 'jobs_spin', 'erp', job2.id, { waitMs: 300 });
      assert.ok(claimCalls <= 5, `expected bounded backoff without busy-spin, got ${claimCalls} claimNext calls in 300ms`);
    } finally {
      dispatch.close();
      storage.loads.claimNext = origClaim;
    }
  });

  it('retains unexpired manual load logs during repoGc and resolves previous load logs even with newer queued loads', async () => {
    const DeliveryArray = ArrayType(ErpRow);
    const jobs = e3.recordComposite('jobs_logs', JobRow, {
      sources: (source) => ({
        erp: source.loadDiff(StringType, DeliveryArray, ($, rows, emit) => {
          $.for(rows, ($, row) => {
            $(emit(row.id, { status: row.status, hours: row.hours, start: some(DAY_0), end: some(DAY_0_END) }));
          });
        }),
        own: source.mutations(StringType),
      }),
      initial: { own: new Map() },
      mutations: (m) => ({ patch: m.patch() }),
    });

    const pkgZip = join(tempDir, 'load-logs.zip');
    await e3.export(e3.package('load_logs', '1.0.0', jobs), pkgZip);
    await packageImport(storage, repo, pkgZip);
    await workspaceCreate(storage, repo, 'ws-logs');
    await workspaceDeploy(storage, repo, 'ws-logs', 'load_logs', '1.0.0', { runner });

    const d1 = await datasetWrite(storage, repo, [{ id: 'e1', status: 'ok', hours: 1n, remove: 0n }], DeliveryArray);
    const job1 = await recordLoadSubmit(storage, repo, 'ws-logs', 'jobs_logs', 'erp', d1, { actor: 'test:logs' });
    const dispatch = new InProcessRecordLoadDispatch({ storage, getRunner: () => runner, stopAfterJobId: job1.id });
    try {
      const done = await dispatch.execute(repo, 'ws-logs', 'jobs_logs', 'erp', job1.id, { waitMs: 30_000 });
      assert.equal(done?.state.type, 'committed');
      assert.equal(done?.execution.type, 'some', 'committed load should record execution ref');
      const execRef = done!.execution.value;

      // Queue a brand-new load without running it — `executionFindCurrent` must
      // still find job1's execution ref instead of hiding it behind a queued job.
      const job2 = await recordLoadSubmit(storage, repo, 'ws-logs', 'jobs_logs', 'erp', d1, { actor: 'test:logs' });
      assert.equal(job2.state.type, 'queued');

      const current = await executionFindCurrent(storage, repo, 'ws-logs', 'jobs_logs.erp');
      assert.equal(current?.executionId, execRef.executionId, 'queued newer load must not hide previous load execution logs');

      // Aggressive GC + history prune (`keepDays: 0, keepRuns: 0, minAge: 0`)
      // must retain job1's execution attempt while job1 is unexpired in `storage.loads`.
      await repoGc(storage, repo, { keepDays: 0, keepRuns: 0, minAge: 0 });
      const stillThere = await storage.refs.executionGet(repo, execRef.taskHash, execRef.inputsHash, execRef.executionId);
      assert.notEqual(stillThere, null, 'repoGc/pruneHistory must keep unexpired manual load execution metadata');
    } finally {
      dispatch.close();
    }
  });

  it('returns cancelled (not failed) on runner handover across Delta, Stage 1, Stage 2, and Stage 3', async () => {
    const DeliveryArray = ArrayType(ErpRow);
    const jobs = e3.recordComposite('jobs_cancel_stages', JobRow, {
      sources: (source) => ({
        erp_delta: source.loadDiff(StringType, DeliveryArray, ($, rows, emit) => {
          $.for(rows, ($, row) => {
            $(emit(row.id, { status: row.status, hours: row.hours, start: some(DAY_0), end: some(DAY_0_END) }));
          });
        }),
        erp_part: source.loadDiff(StringType, DeliveryArray, ($, rows, emit) => {
          $.for(rows, ($, row) => {
            $(emit(row.id, { status: row.status, hours: row.hours, start: some(DAY_0), end: some(DAY_0_END) }));
          });
        }, { partition: { by: [] } }),
        own: source.mutations(StringType),
      }),
      initial: { own: new Map([['o1', job('open', 4n)]]) },
      indexes: (index) => ({
        by_status: index.on(['status']),
        totals: index.totals({ on: ['status'], from: 'start', to: 'end', tile: 'week' }),
      }),
      mutations: (m) => ({ patch: m.patch() }),
    });

    const pkgZip = join(tempDir, 'load-cancel-stages.zip');
    await e3.export(e3.package('load_cancel_stages', '1.0.0', jobs), pkgZip);
    await packageImport(storage, repo, pkgZip);
    await workspaceCreate(storage, repo, 'ws-cancel-stages');
    await workspaceDeploy(storage, repo, 'ws-cancel-stages', 'load_cancel_stages', '1.0.0', { runner });

    const d1 = await datasetWrite(storage, repo, [{ id: 'e1', status: 'open', hours: 2n, remove: 0n }], DeliveryArray);

    const cancelOnCall = (cancelAt: number) => {
      let calls = 0;
      return {
        execute: async (...args: Parameters<LocalTaskRunner['execute']>) => {
          calls++;
          if (calls === cancelAt) {
            return {
              state: 'error' as const,
              cancelled: true,
              cached: false,
              executionId: uuidv7(),
              duration: 1,
            };
          }
          return runner.execute(...args);
        },
      };
    };

    // Delta fast path cancelled by runner handover (without opts.signal aborted)
    const deltaOut = await recordLoad(storage, cancelOnCall(1), repo, 'ws-cancel-stages', 'jobs_cancel_stages', 'erp_delta', d1, {
      actor: 'test:cancel-delta',
    });
    assert.equal(deltaOut.kind, 'cancelled');

    // Stage 1 (partitioned primary) cancelled by runner handover
    const stage1Out = await recordLoad(storage, cancelOnCall(1), repo, 'ws-cancel-stages', 'jobs_cancel_stages', 'erp_part', d1, {
      actor: 'test:cancel-stage1',
    });
    assert.equal(stage1Out.kind, 'cancelled');

    // Stage 2 (index build, call #2 after Stage 1 succeeds) cancelled by runner handover
    const stage2Out = await recordLoad(storage, cancelOnCall(2), repo, 'ws-cancel-stages', 'jobs_cancel_stages', 'erp_part', d1, {
      actor: 'test:cancel-stage2',
    });
    assert.equal(stage2Out.kind, 'cancelled');

    // Stage 3 (summary merge, call #4 after Stage 1 + 2 index builds succeed) cancelled by runner handover
    const stage3Out = await recordLoad(storage, cancelOnCall(4), repo, 'ws-cancel-stages', 'jobs_cancel_stages', 'erp_part', d1, {
      actor: 'test:cancel-stage3',
    });
    assert.equal(stage3Out.kind, 'cancelled');

    // recordLoadOutcomeToState maps `cancelled` to `cancelled` when user-cancelled, and `lost` otherwise.
    const userCancelled = recordLoadOutcomeToState(stage1Out, some({ by: some('alice'), at: new Date() }));
    assert.equal(userCancelled.state.type, 'cancelled');
    assert.equal(userCancelled.succeeded, true);
    const workerStopped = recordLoadOutcomeToState(stage1Out, none);
    assert.equal(workerStopped.state.type, 'lost');
    assert.equal(workerStopped.succeeded, false);
  });
});
