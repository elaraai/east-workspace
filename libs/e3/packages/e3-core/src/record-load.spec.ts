/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Tests for the composite record external load engine (`record-load.ts`):
 * - `encodeFeedSlot` / `decodeFeedSlot` canonical round-trip (special chars, keypaths, empty)
 * - `source.loadDiff` (`replace`) and `source.load` (`patch`) of a few rows (inserts, updates,
 *   deletes, `current`, entry & summary indexes, Tier 3 `verifyRecord` equivalence), and a small
 *   `source.load` by its changes, however many it makes (a `source.loadDiff`'s: `record-diff.spec.ts`)
 * - A `source.load` of a few rows of a large source: its program and a launch a collection, no index
 *   built, no row read in this process, `partition` or not (in pieces: `record-load-pieces.spec.ts`)
 * - A load by its changes that stopped at any of its launches, taken up again from what they left, or
 *   from what is left of that
 * - What a load re-references: what it adds to the record, and no more
 * - The 3-stage pipeline (`partition: { by: [] }`, `none` on `replace`'s old rows)
 * - Content-identical no-op load (zero new commit, `$load.<src>*` & `$pending` updated)
 * - `recordAdvanceLoadFeed` lightweight slot bump without double-applying `patch`
 * - Concurrent `own` mutation + `erp` load CAS reconciliation (entry + summary `merged` + Tier 3 verify)
 * - `handedBack` propagation & refusals (delivery type mismatch, invalid actor, missing/non-load source)
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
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
  UNIT_REFUSED_EXIT_CODE,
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
import { decodeTaskObject } from '@elaraai/e3-types';
import { DatasetSegments } from './dataset-open.js';
import { LocalStorage } from './storage/local/index.js';
import { objectPath } from './storage/local/localHelpers.js';
import type { TaskResult, TaskRunner } from './execution/interfaces.js';
import { LocalTaskRunner } from './execution/LocalTaskRunner.js';
import { packageImport } from './package-files.js';
import { workspaceCreate } from './workspaces.js';
import { workspaceDeploy } from './workspace-files.js';
import { readRecordState } from './record-state.js';
import { recordHistory, recordMutate } from './records.js';
import { recordAdvanceLoadFeed, recordLoad, recordLoadOutcomeToState, recordLoadSubmit, type RecordLoadOutcome } from './record-load.js';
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
import { gcObjectReaders, markReachable } from './gc-graph.js';
import { InProcessRecordLoadDispatch } from './transfer/in-process-loads.js';
import { uuidv7 } from './uuid.js';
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

describe('recordLoad, the composite load engine', () => {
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

  /**
   * Deploys, to a workspace of its own, a record of two sources a `source.load`
   * writes, `plain` and, with a `partition`, `pieces`, beside an index of its
   * rows and a summary, all on east-c.
   *
   * @returns Loads `count` rows of a source from `first` on, on a runner, and
   *   checks how that ends: committed, unless told otherwise
   */
  async function deployLoads(ws: string): Promise<(source: string, first: number, count: number, hours: bigint, how?: {
    on?: Parameters<typeof recordLoad>[1]; ends?: RecordLoadOutcome['kind']; beforeCommit?: () => Promise<boolean>;
  }) => Promise<void>> {
    const Delivery = DictType(IntegerType, IntegerType);
    const onC = { runner: { runtime: 'east-c' as const, platforms: [] } };
    const jobs = e3.recordComposite('jobs_held', JobRow, {
      sources: (source) => {
        const sets: Parameters<typeof source.load<typeof IntegerType, typeof Delivery>>[2] = ($, delivery, _current, emit) => {
          $.for(delivery, ($, hours, id) => {
            $(emit.set(id, { status: 'open', hours, start: some(DAY_0), end: some(DAY_0_END) }));
          });
        };
        return {
          plain: source.load(IntegerType, Delivery, sets, onC),
          pieces: source.load(IntegerType, Delivery, sets, { ...onC, partition: {} }),
          own: source.mutations(StringType),
        };
      },
      initial: { own: new Map([['o-1', job('draft', 2n)]]) },
      indexes: (index) => ({
        by_status: index.on(['status'], onC),
        totals: index.totals({ on: ['status'], from: 'start', to: 'end', tile: 'day' }, onC),
      }),
      mutations: (m) => ({ patch: m.patch() }),
    });

    const pkgZip = join(tempDir, `${ws}.zip`);
    await e3.export(e3.package(ws, '1.0.0', jobs), pkgZip);
    await packageImport(storage, repo, pkgZip);
    await workspaceCreate(storage, repo, ws);
    await workspaceDeploy(storage, repo, ws, ws, '1.0.0', { runner });

    return async (source, first, count, hours, { on = runner, ends = 'committed', beforeCommit } = {}) => {
      const rows = new SortedMap(Array.from({ length: count }, (_, i) => [BigInt(first + i), hours] as const), compareFor(IntegerType));
      const out = await recordLoad(storage, on, repo, ws, 'jobs_held', source, await datasetWrite(storage, repo, rows, Delivery), {
        actor: 'test:held', ...(beforeCommit !== undefined && { beforeCommit }),
      });
      assert.equal(out.kind, ends, out.kind === 'failed' ? out.stderr : out.kind);
    };
  }

  it('makes a load of a few rows by what it changes: its program, and a launch a collection, whatever the source holds', async () => {
    const load = await deployLoads('ws-changes');
    const stateOf = async (): Promise<Awaited<ReturnType<typeof readRecordState>>> => {
      const ref = await storage.datasets.read(repo, 'ws-changes', 'records/jobs_held');
      assert.ok(ref?.type === 'value');
      return readRecordState(storage, repo, ref.value.hash);
    };
    const segmentsOf = async (manifest: string): Promise<string[]> => (await DatasetSegments.open(storage, repo, manifest)).manifest.entries.map((entry) => entry.hash);

    for (const source of ['plain', 'pieces']) {
      await load(source, 0, 20_000, 1n);
      const [anew] = await recordHistory(storage, repo, 'ws-changes', 'jobs_held');
      assert.equal(anew?.commit.delta.type, 'none', `${source}: most of the source is written anew`);
      const before = await stateOf();
      const held = new Set((await Promise.all([before.primary, ...before.sources.values(), ...[...before.indexes.values()].flatMap(({ sources, merged }) => [
        ...sources.values(), ...(merged.type === 'some' ? [merged.value] : []),
      ])].map(segmentsOf))).flat());

      /** The collections a load of the source may change, by the manifests the record holds. */
      const collections = new Map([
        [before.sources.get(source)!, `primary:${source}`],
        ...[...before.indexes].flatMap(([name, { sources, merged }]): [string, string][] => [
          [sources.get(source)!, name], ...(merged.type === 'some' ? [[merged.value, `${name}, merged`] as [string, string]] : []),
        ]),
      ]);
      const ran: string[] = [];
      const watched = {
        execute: async (...args: Parameters<LocalTaskRunner['execute']>) => {
          const [, taskHash, inputHashes] = args;
          const { kind } = decodeTaskObject(await storage.objects.read(repo, taskHash)).output;
          ran.push(kind.type !== 'patch' ? 'program' : `${collections.get(inputHashes[0]!)}${kind.value.fold.type === 'some' ? ' (summed)' : ''}`);
          return runner.execute(...args);
        },
      };
      // A runner reads the store's files itself, so what is read through the store is read in this process
      const { objects } = storage;
      const [read, readRange] = [objects.read.bind(objects), objects.readRange.bind(objects)];
      const readHere: string[] = [];
      objects.read = (of, hash) => { readHere.push(hash); return read(of, hash); };
      objects.readRange = (of, hash, offset, length) => { readHere.push(hash); return readRange(of, hash, offset, length); };
      try {
        await load(source, 19_998, 4, 2n, { on: watched });
      } finally {
        Object.assign(objects, { read, readRange });
      }

      assert.deepEqual(ran.sort(), ['by_status', `primary:${source}`, 'program', 'totals (summed)', 'totals, merged (summed)']);
      assert.deepEqual(readHere.filter((hash) => held.has(hash)), [], `${source}: this process read rows the record held`);
      const [byChanges] = await recordHistory(storage, repo, 'ws-changes', 'jobs_held');
      assert.equal(byChanges?.commit.delta.type, 'some', `${source}: its commit names what it changed`);
      const [was, is] = [await segmentsOf(before.sources.get(source)!), await segmentsOf((await stateOf()).sources.get(source)!)];
      assert.ok(was.length > 3, `the source is held in ${was.length} segments`);
      assert.ok(is.filter((hash) => !was.includes(hash)).length <= 2, `${source}: 4 rows at its end wrote ${is.filter((hash) => !was.includes(hash)).length} of its ${is.length} segments`);
    }

    const rep = await verifyRecord(storage, repo, 'ws-changes', 'jobs_held', { tier: 'equivalence' });
    assert.deepEqual(rep.issues.map((issue) => issue.message), []);
  });

  it('takes up a load that stopped at a launch from what its launches had left, and makes again what has gone since', async () => {
    const load = await deployLoads('ws-taken-up');
    await load('plain', 0, 20_000, 1n);

    /** What each execution of a load came to, in the order it was asked for. */
    let ran: { asked: string; inputs: readonly string[]; kind: string; result: TaskResult }[] = [];
    /** A runner whose `stopAt`th execution is one it was stopped in. */
    const heard = (stopAt?: number): Pick<TaskRunner, 'execute'> => {
      let calls = 0;
      ran = [];
      return {
        execute: async (...args) => {
          const stopped = ++calls === stopAt;
          const [, taskHash, inputs] = args;
          const { kind } = decodeTaskObject(await storage.objects.read(repo, taskHash)).output;
          const result: TaskResult = stopped ? { state: 'error', cancelled: true, cached: false, executionId: uuidv7() } : await runner.execute(...args);
          ran.push({ asked: [taskHash, ...inputs].join(' '), inputs, kind: kind.type, result });
          return result;
        },
      };
    };

    /** Two rows the source holds and two it does not, another two each time, so
     *  that a load of them changes every collection. */
    let end = 20_000;
    const next = (): readonly [first: number, count: number, hours: bigint] => [(end += 2) - 4, 4, BigInt(end)];

    // Its program, and a launch for its rows, for its index, and for the totals
    // of its source and the merged ones
    for (const stopAt of [1, 2, 3, 4, 5]) {
      const rows = next();
      await load('plain', ...rows, { on: heard(stopAt), ends: 'cancelled' });
      const left = new Set(ran.filter(({ result }) => result.state === 'success').map(({ asked }) => asked));

      await load('plain', ...rows, { on: heard() });
      assert.equal(ran.length, 5, `stopped at ${stopAt}, it runs its program and its launches once`);
      for (const { asked, kind, result } of ran) {
        assert.equal(result.cached, left.has(asked), `stopped at ${stopAt}: a ${kind} it had${left.has(asked) ? '' : ' not'} run`);
      }
      const [last] = await recordHistory(storage, repo, 'ws-taken-up', 'jobs_held');
      assert.equal(last?.commit.delta.type, 'some', 'it is made by its changes');
    }

    // Every launch ran, and its worker lost it before the commit: whatever an
    // execution had made that is gone when the load is taken up is made again,
    // and nothing else is
    const { readObject, readHead } = gcObjectReaders(storage, repo);
    const reached = (hash: string): Promise<Set<string>> => markReachable(readObject, new Set([hash]), { readHead });
    for (const [of, segment] of [0, 1, 2, 3, 4].flatMap((of) => [[of, true], [of, false]] as const)) {
      const rows = next();
      await load('plain', ...rows, { on: heard(), ends: 'fenced', beforeCommit: () => Promise.resolve(false) });
      const { asked, inputs, kind, result } = ran[of]!;
      assert.equal(kind, of === 0 ? 'changes' : 'patch');
      const held = await reached(inputs[0]!);
      const gone = segment ? [...await reached(result.outputHash!)].find((hash) => !held.has(hash) && hash !== result.outputHash) : result.outputHash;
      rmSync(objectPath(repo, gone!));

      await load('plain', ...rows, { on: heard() });
      assert.equal(ran.length, 6, `${segment ? 'a segment' : 'the manifest'} of execution ${of} is gone: the load is served, looks, and runs that one again`);
      assert.deepEqual(ran.filter((execution) => !execution.result.cached).map((execution) => execution.asked), [asked]);
      const ref = await storage.datasets.read(repo, 'ws-taken-up', 'records/jobs_held');
      assert.ok(ref?.type === 'value');
      const names = [...await reached(ref.value.hash)];
      const stored = await storage.objects.touch(repo, names);
      assert.deepEqual(names.filter((_, i) => !stored[i]), [], 'the record names nothing that is gone');
    }

    const rep = await verifyRecord(storage, repo, 'ws-taken-up', 'jobs_held', { tier: 'equivalence' });
    assert.deepEqual(rep.issues.map((issue) => issue.message), []);
  });

  it('ends as a launch of it did, but writes its source anew where the collection refused the change, which a runner says by its exit code alone', async () => {
    const load = await deployLoads('ws-launch-ends');
    await load('plain', 0, 20_000, 1n);
    const refOf = async (): Promise<string> => {
      const ref = await storage.datasets.read(repo, 'ws-launch-ends', 'records/jobs_held');
      assert.ok(ref?.type === 'value');
      return ref.value.hash;
    };
    /** A runner whose launches of a change to a collection all end so. */
    const ending = (end: Partial<TaskResult>): Pick<TaskRunner, 'execute'> => ({
      execute: async (...args) => {
        const { kind } = decodeTaskObject(await storage.objects.read(repo, args[1])).output;
        return kind.type === 'patch' ? { state: 'failed', cached: false, executionId: uuidv7(), ...end } : runner.execute(...args);
      },
    });

    const before = await refOf();
    for (const [how, end, ends] of [
      ['raised', { exitCode: 1 }, 'failed'],
      ['aborted, on Windows', { exitCode: 3 }, 'failed'],
      ['aborted, as a shell says it', { exitCode: 134 }, 'failed'],
      ['was killed for its memory', { exitCode: 137 }, 'failed'],
      ['ended with no exit code', { state: 'error', error: 'its runner is gone' }, 'failed'],
      ['was handed back', { handedBack: 'no-capacity' }, 'handed_back'],
      ['was stopped', { state: 'error', cancelled: true }, 'cancelled'],
    ] as const) {
      await load('plain', 19_998, 4, 2n, { on: ending(end), ends });
      assert.equal(await refOf(), before, `a launch ${how}: the record is as it was`);
    }

    await load('plain', 19_998, 4, 2n, { on: ending({ exitCode: UNIT_REFUSED_EXIT_CODE }) });
    const [anew] = await recordHistory(storage, repo, 'ws-launch-ends', 'jobs_held');
    assert.equal(anew?.commit.delta.type, 'none', 'it is not made by its changes');
    const rep = await verifyRecord(storage, repo, 'ws-launch-ends', 'jobs_held', { tier: 'equivalence' });
    assert.deepEqual(rep.issues.map((issue) => issue.message), []);
  });

  it('re-references what a load adds to the record, and nothing the record holds already', async () => {
    const load = await deployLoads('ws-held');
    /** The record's state, and every object it names, as gc's mark finds them. */
    const held = async (): Promise<{ state: string; objects: Set<string> }> => {
      const ref = await storage.datasets.read(repo, 'ws-held', 'records/jobs_held');
      assert.ok(ref?.type === 'value');
      const { readObject, readHead } = gcObjectReaders(storage, repo);
      return { state: ref.value.hash, objects: await markReachable(readObject, new Set([ref.value.hash]), { readHead }) };
    };

    for (const source of ['plain', 'pieces']) {
      await load(source, 0, 20_000, 1n);
      const before = await held();
      assert.ok(before.objects.size > 10, `the source is held in several segments: ${before.objects.size} objects`);

      const touched = new Set<string>();
      const { objects } = storage;
      const touch = objects.touch.bind(objects);
      objects.touch = (of, hashes) => {
        for (const hash of hashes) touched.add(hash);
        return touch(of, hashes);
      };
      try {
        await load(source, 10_000, 3, 2n);
      } finally {
        objects.touch = touch;
      }

      const after = await held();
      const again = [...touched].filter((hash) => before.objects.has(hash));
      assert.equal(again.length, 0, `${source}: 3 rows re-referenced ${again.length} of the ${before.objects.size} objects the record held`);
      // The commit's own write stores the state object
      const missed = [...after.objects].filter((hash) => !before.objects.has(hash) && !touched.has(hash) && hash !== after.state);
      assert.deepEqual(missed, [], `${source}: every object the load added is re-referenced before the record names it`);
    }

    const rep = await verifyRecord(storage, repo, 'ws-held', 'jobs_held', { tier: 'equivalence' });
    assert.equal(rep.ok, true, `verifyRecord failed: ${rep.issues.map((issue) => issue.message).join('; ')}`);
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

  it('makes a small delivery\'s load by its changes however many they are', async () => {
    // One Integer, 5,000, is a delivery of 5,000 rows: more than a small one holds
    const onC = { runner: { runtime: 'east-c' as const, platforms: [] } };
    const jobs = e3.recordComposite('jobs_fallback', JobRow, {
      sources: (source) => ({
        erp: source.load(IntegerType, IntegerType, ($, count, _current, emit) => {
          const i = $.let(0n);
          $.while(i.less(count), ($) => {
            $(emit.set(i, {
              status: 'open',
              hours: 1n,
              start: some(DAY_0),
              end: some(DAY_0_END),
            }));
            $.assign(i, i.add(1n));
          });
        }, onC),
        own: source.mutations(StringType),
      }),
      initial: { own: new Map([['o-1', job('draft', 2n)]]) },
      indexes: (index) => ({
        by_status: index.on(['status'], onC),
        totals: index.totals({ on: ['status'], from: 'start', to: 'end', tile: 'day' }, onC),
      }),
      mutations: (m) => ({ patch: m.patch() }),
    });

    const pkgZip = join(tempDir, 'load-fallback.zip');
    await e3.export(e3.package('load_fallback', '1.0.0', jobs), pkgZip);
    await packageImport(storage, repo, pkgZip);
    await workspaceCreate(storage, repo, 'ws-fallback');
    await workspaceDeploy(storage, repo, 'ws-fallback', 'load_fallback', '1.0.0', { runner });

    const countHash = await datasetWrite(storage, repo, 5_000n, IntegerType);
    const out = await recordLoad(storage, runner, repo, 'ws-fallback', 'jobs_fallback', 'erp', countHash, {
      actor: 'test:fallback',
    });
    assert.equal(out.kind, 'committed', out.kind === 'failed' ? out.stderr : out.kind);
    const [last] = await recordHistory(storage, repo, 'ws-fallback', 'jobs_fallback');
    assert.equal(last?.commit.delta.type, 'some');

    const rep = await verifyRecord(storage, repo, 'ws-fallback', 'jobs_fallback', { tier: 'equivalence' });
    assert.deepEqual(rep.issues.map((issue) => issue.message), []);
    const finalVal = await workspaceGetDataset(storage, repo, 'ws-fallback', [variant('field', 'records'), variant('field', 'jobs_fallback')]) as SortedMap<unknown, JobRowVal>;
    assert.equal(finalVal.size, 5_001);
  });

  it('names the load that landed on the record, and lands none whose worker no longer holds it', async () => {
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

    const load = (deliveryHash: string, loadId: string, held: boolean) =>
      recordLoad(storage, runner, repo, 'ws-fence', 'jobs_fence', 'erp', deliveryHash, {
        actor: 'test:fence', loadId, manual: true, beforeCommit: () => Promise.resolve(held),
      });
    const status = async () => {
      const rows = await workspaceGetDataset(storage, repo, 'ws-fence', [variant('field', 'records'), variant('field', 'jobs_fence')]) as SortedMap<unknown, JobRowVal>;
      return rows.get(variant('erp', 'e1'))?.status;
    };
    const named = async () => {
      const ref = await storage.datasets.read(repo, 'ws-fence', 'records/jobs_fence');
      assert.ok(ref?.type === 'value');
      return ref.value.versions.get(loadIdSlot('erp'));
    };

    // The store orders loads, so an id says nothing of when its load was sent:
    // the older of two lands after the newer.
    const [older, newer] = [uuidv7(), uuidv7()];
    assert.equal((await load(d1, newer, true)).kind, 'committed');
    assert.equal(await named(), newer);
    assert.equal((await load(d2, older, true)).kind, 'committed');
    assert.equal(await named(), older);

    // A load whose worker lost it lands nothing.
    assert.equal((await load(d1, uuidv7(), false)).kind, 'fenced');
    assert.equal(await status(), 'second');
    assert.equal(await named(), older);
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
    assert.equal(claimed?.job.id, job1.id);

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
      await dispatch.close();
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
      await dispatch.close();
    }
  });

  it('returns cancelled (not failed) on runner handover across Delta, its launches, Stage 1, Stage 2, and Stage 3', async () => {
    const DeliveryArray = ArrayType(ErpRow);
    const jobs = e3.recordComposite('jobs_cancel_stages', JobRow, {
      sources: (source) => ({
        erp_delta: source.load(StringType, DeliveryArray, ($, rows, _current, emit) => {
          $.for(rows, ($, row) => {
            $(emit.set(row.id, { status: row.status, hours: row.hours, start: some(DAY_0), end: some(DAY_0_END) }));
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

    /** A runner that answers its `cancelAt`th call as one it was stopped in. */
    const cancelOnCall = (cancelAt: number): Pick<TaskRunner, 'execute'> => {
      let calls = 0;
      const stopped = (): TaskResult => ({ state: 'error', cancelled: true, cached: false, executionId: uuidv7() });
      return { execute: async (...args) => (++calls === cancelAt ? stopped() : runner.execute(...args)) };
    };

    // A load by its changes cancelled by runner handover (without opts.signal aborted): its program, call #1, or the
    // first or the last of the launches that apply them, one a collection
    const refOf = async () => {
      const ref = await storage.datasets.read(repo, 'ws-cancel-stages', 'records/jobs_cancel_stages');
      assert.ok(ref?.type === 'value');
      return ref.value.hash;
    };
    const before = await refOf();
    for (const cancelAt of [1, 2, 5]) {
      const deltaOut = await recordLoad(storage, cancelOnCall(cancelAt), repo, 'ws-cancel-stages', 'jobs_cancel_stages', 'erp_delta', d1, {
        actor: 'test:cancel-delta',
      });
      assert.equal(deltaOut.kind, 'cancelled', `call ${cancelAt}`);
      assert.equal(await refOf(), before, `cancelled at call ${cancelAt}, it changed nothing`);
    }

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
