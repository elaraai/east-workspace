/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * End-to-end tests for Composite Records Core (`e3-core`):
 * - `splicePrimaryManifest` (canonical source ordering, segment reuse, purity checks)
 * - `splitFlatManifestBySource` (round-trip flat spliced primary -> per-source manifests)
 * - `mergeSummaryManifests` & `reconcileSummaryMerged` (all 3 paths + overflow refusal)
 * - `workspaceDeploy` minting `$composite_record` with per-source primary/entry-index & merged summary
 * - `recordMutate` (`patch`, `edit`, `reduce`): untouched external source invariance, `$external`
 *   refusal (including stale `replace`), multi-solution-source mutations
 * - `recordLayDraft` + `functionCallUnkept`: fail-closed on external writes, `$composite_record`
 *   preservation, reading drafted composite entry & summary indexes
 * - `recordReindex`, `recordCompact` (`$load.*.commit` cleanup), `recordSystemCommit` (`$rollback` / `$restore`),
 *   `runRecordMigrations` (`rows`, `value`), `recordDescribe.sources`, and dataflow tasks
 *   reading composite records & expanded entry indexes.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  ArrayType,
  DateTimeType,
  DictType,
  East,
  IntegerType,
  NullType,
  OptionType,
  PatchType,
  SortedMap,
  StringType,
  StructType,
  VariantType,
  compareFor,
  decodeBeast2For,
  diffFor,
  encodeBeast2For,
  equalFor,
  none,
  some,
  toEastTypeValue,
  variant,
  type ValueTypeOf,
} from '@elaraai/east';
import {
  RecordIndexObjectType,
  RecordSummaryTotalsType,
  TaskObjectType,
  manifestElementCount,
} from '@elaraai/e3-types';
import e3 from '@elaraai/e3';
import { LocalStorage } from './storage/local/index.js';
import { objectPath } from './storage/local/localHelpers.js';
import { LocalTaskRunner } from './execution/LocalTaskRunner.js';
import { packageImport } from './package-files.js';
import { workspaceCreate } from './workspaces.js';
import { workspaceDeploy } from './workspace-files.js';
import { readRecordState, writeRecordState } from './record-state.js';
import {
  recordCompact,
  recordDescribe,
  recordDraftMutation,
  recordHistory,
  recordLayDraft,
  recordMutate,
  recordReindex,
  recordSystemCommit,
  resolveRecord,
} from './records.js';
import {
  mergeSummaryManifests,
  primarySplice,
  reconcileSummaryMerged,
  splicePrimaryManifest,
  splitFlatManifestBySource,
  type SummaryTotals,
} from './record-composite.js';
import { readDatasetWhole, readManifest } from './dataset-open.js';
import { verifyRecord } from './record-verify.js';
import { gcObjectReaders, markReachable, touchReachable } from './gc-graph.js';
import { datasetWrite } from './trees.js';
import { DatasetRefConflictError } from './errors.js';
import { functionCallResult, functionCallRun, functionCallStart } from './execution/functionCall.js';
import { functionCallUnkept } from './execution/functionCallUnkept.js';
import { LocalOrchestrator } from './dataflow/orchestrator/LocalOrchestrator.js';
import { stepPrepareTask } from './dataflow/steps.js';
import { createTempDir, createTestRepo, removeTempDir, removeTestRepo } from './test-helpers.js';

const JobRow = StructType({
  status: StringType,
  hours: IntegerType,
  start: OptionType(DateTimeType),
  end: OptionType(DateTimeType),
});
type JobRowVal = ValueTypeOf<typeof JobRow>;

const DeliveryRow = StructType({
  id: StringType,
  status: StringType,
  hours: IntegerType,
});

const DAY_0 = new Date('2026-06-01T00:00:00.000Z');
const DAY_0_END = new Date('2026-06-01T08:00:00.000Z');
const DAY_1 = new Date('2026-06-02T00:00:00.000Z');
const DAY_1_END = new Date('2026-06-02T06:00:00.000Z');

function job(status: string, hours: bigint, day: 0 | 1 | null = 0): JobRowVal {
  if (day === null) return { status, hours, start: none, end: none };
  return {
    status,
    hours,
    start: some(day === 0 ? DAY_0 : DAY_1),
    end: some(day === 0 ? DAY_0_END : DAY_1_END),
  };
}

describe('composite records core', () => {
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

  it('splicePrimaryManifest and splitFlatManifestBySource round-trip multi-source manifests canonically and enforce tag purity', async () => {
    const KeyType = VariantType({ erp: StringType, own: StringType, wms: StringType });
    const TableType = DictType(KeyType, JobRow);
    const keyCmp = compareFor(KeyType);

    const erpRows = new SortedMap(
      Array.from({ length: 2_500 }, (_, i) => [variant('erp', `e-${String(i).padStart(4, '0')}`), job('open', BigInt(i + 1), 0)] as const),
      keyCmp,
    );
    const ownRows = new SortedMap(
      Array.from({ length: 2_200 }, (_, i) => [variant('own', `o-${String(i).padStart(4, '0')}`), job('draft', BigInt(i + 1), 1)] as const),
      keyCmp,
    );
    const wmsRows = new SortedMap<ValueTypeOf<typeof KeyType>, JobRowVal>([], keyCmp);

    const erpHash = await datasetWrite(storage, repo, erpRows, TableType);
    const ownHash = await datasetWrite(storage, repo, ownRows, TableType);
    const wmsHash = await datasetWrite(storage, repo, wmsRows, TableType);

    // Deliberately pass map in non-canonical insertion order (wms, own, erp)
    const splicedHash = await splicePrimaryManifest(
      storage,
      repo,
      new Map([['wms', wmsHash], ['own', ownHash], ['erp', erpHash]]),
      toEastTypeValue(TableType),
    );

    const splicedManifest = (await readManifest(storage, repo, splicedHash))!;
    const erpManifest = (await readManifest(storage, repo, erpHash))!;
    const ownManifest = (await readManifest(storage, repo, ownHash))!;
    assert.ok(erpManifest.entries.length >= 2, 'erp spans multiple segments');
    assert.ok(ownManifest.entries.length >= 2, 'own spans multiple segments');
    assert.equal(manifestElementCount(splicedManifest), 4_700);
    // Exact segment hash reuse in canonical order: erp then own (wms empty)
    assert.deepEqual(
      splicedManifest.entries.map((e) => e.hash),
      [...erpManifest.entries.map((e) => e.hash), ...ownManifest.entries.map((e) => e.hash)],
    );

    // Round-trip splitFlatManifestBySource reproduces per-source manifests cleanly
    const split = await splitFlatManifestBySource(storage, repo, toEastTypeValue(TableType), splicedHash, ['wms', 'erp', 'own']);
    assert.deepEqual([...split.keys()], ['erp', 'own', 'wms']);
    const decodedErp = decodeBeast2For(TableType)(await readDatasetWhole(storage, repo, split.get('erp')!));
    const decodedOwn = decodeBeast2For(TableType)(await readDatasetWhole(storage, repo, split.get('own')!));
    const decodedWms = decodeBeast2For(TableType)(await readDatasetWhole(storage, repo, split.get('wms')!));
    assert.ok(equalFor(TableType)(decodedErp, erpRows));
    assert.ok(equalFor(TableType)(decodedOwn, ownRows));
    assert.equal(decodedWms.size, 0);

    // Variant case-set refusal: omitting a declared Variant source case ('wms') must fail
    await assert.rejects(
      splicePrimaryManifest(storage, repo, new Map([['erp', erpHash], ['own', ownHash]]), toEastTypeValue(TableType)),
      /3 cases.*2 sources/i,
    );

    // Source-tag purity refusal: passing own's manifest under source 'erp' must fail
    await assert.rejects(
      splicePrimaryManifest(storage, repo, new Map([['erp', ownHash], ['own', ownHash], ['wms', wmsHash]]), toEastTypeValue(TableType)),
      /source tag|own|erp/i,
    );
  });

  it('deploys, mutates, drafts, reindexes, compacts, rolls back, describes, and runs tasks/functions on a composite record', async () => {
    const jobs = e3.recordComposite('jobs', JobRow, {
      sources: (source) => ({
        erp: source.load(StringType, ArrayType(DeliveryRow), () => {}),
        own: source.mutations(StringType),
        plan: source.mutations(StringType),
      }),
      initial: {
        own: new Map([
          ['j-1', job('open', 4n, 0)],
          ['j-2', job('done', 6n, 1)],
        ]),
        plan: new Map([
          ['p-1', job('open', 2n, 0)],
        ]),
      },
      indexes: (index) => ({
        by_status: index.on(['status']),
        totals_by_status: index.totals({ on: ['status'], from: 'start', to: 'end', tile: 'day' }),
      }),
      mutations: (mutation, { state, edit }) => ({
        patch: mutation.patch(),
        set_both: mutation.edit(East.function([state, StringType, IntegerType, edit], NullType, ($, _s, id, hours, emit) => {
          $(emit.set(variant('own', id), { status: 'open', hours, start: some(DAY_0), end: some(DAY_0_END) }));
          $(emit.set(variant('plan', id), { status: 'open', hours: hours.add(1n), start: some(DAY_0), end: some(DAY_0_END) }));
        })),
        bump_reduce: mutation.reduce(East.function([state, StringType, IntegerType], state, ($, current, id, delta) => {
          const next = $.let(current.copy());
          const cur = $.let(current.tryGet(variant('own', id)));
          $.match(cur, {
            some: ($, row) => {
              $(next.delete(variant('own', id)));
              $(next.insert(variant('own', id), { ...row, hours: row.hours.add(delta) }));
            },
            none: () => {},
          });
          return next;
        })),
        bad_reduce_ext: mutation.reduce(East.function([state, StringType], state, ($, current, id) => {
          const next = $.let(current.copy());
          $(next.insert(variant('erp', id), { status: 'hacked', hours: 99n, start: none, end: none }));
          return next;
        })),
      }),
    });

    const countOpen = e3.task(
      'count_open',
      { inputs: [e3.index(jobs.indexes.by_status), e3.index(jobs.indexes.totals_by_status)], output: IntegerType },
      ($, byStatus, totals) => {
        const entries = $.let(byStatus.of('open').collect($));
        const tiles = $.let(totals.totals({ on: { status: 'open' }, from: DAY_0, to: DAY_1_END }).collect($));
        return entries.size().add(tiles.size());
      },
    );

    const fnOpenCount = e3.function(
      'fn_open_count',
      { inputs: [e3.index(jobs.indexes.by_status)], args: [StringType], output: IntegerType, drafts: [jobs] },
      ($, byStatus, status) => byStatus.of(status).collect($).size(),
    );

    const pkgZip = join(tempDir, 'composite-main.zip');
    await e3.export(e3.package('composite_main', '1.0.0', jobs, countOpen, fnOpenCount), pkgZip);
    await packageImport(storage, repo, pkgZip);
    await workspaceCreate(storage, repo, 'ws-main');
    await workspaceDeploy(storage, repo, 'ws-main', 'composite_main', '1.0.0', { runner });

    // 1. recordDescribe reports composite sources
    const desc = await recordDescribe(storage, repo, 'ws-main', 'jobs');
    assert.ok(desc !== null);
    assert.deepEqual(desc.sources.map((s) => [s.name, s.external]), [
      ['erp', true],
      ['own', false],
      ['plan', false],
    ]);

    // 2. Inspect initial $composite_record state
    const ref0 = await storage.datasets.read(repo, 'ws-main', 'records/jobs');
    assert.ok(ref0?.type === 'value');
    const state0 = await readRecordState(storage, repo, ref0.value.hash);
    assert.equal(state0.kind, 'composite');
    const erpPrimary0 = state0.sources.get('erp')!;
    const erpByStatus0 = state0.indexes.get('by_status')!.sources.get('erp')!;
    const erpTotals0 = state0.indexes.get('totals_by_status')!.sources.get('erp')!;
    assert.equal(state0.indexes.get('by_status')!.merged.type, 'none');
    assert.equal(state0.indexes.get('totals_by_status')!.merged.type, 'some');

    // Seed external 'erp' rows via recordSystemCommit (`$restore` with spliced primary)
    const KeyType = jobs.type.key;
    const TableType = jobs.type;
    const keyCmp = compareFor(KeyType);
    const erpSeeded = new SortedMap([[variant('erp', 'e-1'), job('open', 10n, 0)]], keyCmp);
    const erpSeedHash = await datasetWrite(storage, repo, erpSeeded, TableType);
    const nextPrimary0 = await splicePrimaryManifest(storage, repo, new Map([...state0.sources, ['erp', erpSeedHash]]), toEastTypeValue(TableType));
    const seedCommit = await recordSystemCommit(storage, runner, repo, 'ws-main', 'jobs', {
      name: '$restore',
      target: { state: nextPrimary0, applied: [] },
      actor: 'test:seed',
    });
    assert.equal(seedCommit.kind, 'committed', JSON.stringify(seedCommit));
    const stateSeeded = await readRecordState(storage, repo, seedCommit.stateHash);
    assert.equal(stateSeeded.kind, 'composite');
    const erpPrimarySeeded = stateSeeded.sources.get('erp')!;
    const erpByStatusSeeded = stateSeeded.indexes.get('by_status')!.sources.get('erp')!;
    const erpTotalsSeeded = stateSeeded.indexes.get('totals_by_status')!.sources.get('erp')!;
    assert.notEqual(erpPrimarySeeded, erpPrimary0);
    assert.notEqual(erpByStatusSeeded, erpByStatus0);
    assert.notEqual(erpTotalsSeeded, erpTotals0);

    // 3. Multi-solution-source edit (`set_both`) touches ONLY `own` & `plan`, leaving `erp` manifests byte-for-byte identical
    const editRes = await recordMutate(
      storage, runner, repo, 'ws-main', 'jobs', 'set_both',
      [encodeBeast2For(StringType)('m-1'), encodeBeast2For(IntegerType)(7n)],
      { actor: 'test:edit' },
    );
    assert.equal(editRes.kind, 'committed', JSON.stringify(editRes));
    const stateAfterEdit = await readRecordState(storage, repo, editRes.stateHash);
    assert.equal(stateAfterEdit.kind, 'composite');
    assert.equal(stateAfterEdit.sources.get('erp'), erpPrimarySeeded, 'erp primary untouched by solution mutation');
    assert.equal(stateAfterEdit.indexes.get('by_status')!.sources.get('erp'), erpByStatusSeeded, 'erp entry index untouched');
    assert.equal(stateAfterEdit.indexes.get('totals_by_status')!.sources.get('erp'), erpTotalsSeeded, 'erp summary source untouched');

    // 4. Reduce mutation (`bump_reduce`) succeeds on `own` and leaves `erp` and `plan` untouched
    const planPrimaryBeforeReduce = stateAfterEdit.sources.get('plan')!;
    const reduceRes = await recordMutate(
      storage, runner, repo, 'ws-main', 'jobs', 'bump_reduce',
      [encodeBeast2For(StringType)('j-1'), encodeBeast2For(IntegerType)(5n)],
      { actor: 'test:reduce' },
    );
    assert.equal(reduceRes.kind, 'committed', JSON.stringify(reduceRes));
    const stateAfterReduce = await readRecordState(storage, repo, reduceRes.stateHash);
    assert.equal(stateAfterReduce.kind, 'composite');
    assert.equal(stateAfterReduce.sources.get('erp'), erpPrimarySeeded);
    assert.equal(stateAfterReduce.sources.get('plan'), planPrimaryBeforeReduce);

    // 5. External-source mutation refusals (`$external`):
    // 5a. `patch` targeting `erp` -> invalid
    const emptyMap = new SortedMap<ValueTypeOf<typeof KeyType>, JobRowVal>([], keyCmp);
    const badPatchMap = new SortedMap([[variant('erp', 'e-99'), job('open', 1n, null)]], keyCmp);
    const badPatch = encodeBeast2For(PatchType(TableType))(diffFor(TableType)(emptyMap, badPatchMap));
    const badPatchRes = await recordMutate(storage, runner, repo, 'ws-main', 'jobs', 'patch', [badPatch], { actor: 'test:bad-patch' });
    assert.equal(badPatchRes.kind, 'invalid', `expected invalid for external patch, got ${JSON.stringify(badPatchRes)}`);
    assert.match(badPatchRes.message, /erp|external/i);

    // 5b. Stale whole-state `replace` patch targeting `erp` -> invalid (not conflict!)
    const staleReplace = encodeBeast2For(PatchType(TableType))(variant('replace', {
      before: emptyMap,
      after: badPatchMap,
    }));
    const staleReplaceRes = await recordMutate(storage, runner, repo, 'ws-main', 'jobs', 'patch', [staleReplace], { actor: 'test:stale-replace' });
    assert.equal(staleReplaceRes.kind, 'invalid', `expected invalid for external replace, got ${JSON.stringify(staleReplaceRes)}`);
    assert.match(staleReplaceRes.message, /erp|external/i);

    // 5c. `reduce` attempting to write `erp` -> invalid
    const badReduceRes = await recordMutate(
      storage, runner, repo, 'ws-main', 'jobs', 'bad_reduce_ext',
      [encodeBeast2For(StringType)('e-bad')],
      { actor: 'test:bad-reduce' },
    );
    assert.equal(badReduceRes.kind, 'invalid', `expected invalid for external reduce, got ${JSON.stringify(badReduceRes)}`);
    assert.match(badReduceRes.message, /erp|external/i);

    // 6. `recordLayDraft`: fail-closed on external patch, succeeds on `own` patch, and `functionCallUnkept` reads drafted composite index!
    const resolved = (await resolveRecord(storage, repo, 'ws-main', 'jobs'))!;
    const draftRunOpts = { timeoutMs: 30_000, maxLogBytes: 65_536, declaredIndexes: resolved.indexes };
    const badDraft = await recordLayDraft(
      storage, runner, repo, stateAfterReduce,
      { mutation: resolved.mutations.get('patch')!, args: [badPatch] },
      draftRunOpts,
    );
    assert.equal(badDraft.kind, 'invalid');
    assert.match(badDraft.message, /erp|external/i);

    const goodDraftPatch = encodeBeast2For(PatchType(TableType))(diffFor(TableType)(
      emptyMap,
      new SortedMap([[variant('own', 'draft-open'), job('open', 3n, 0)]], keyCmp),
    ));
    const goodDraft = await recordLayDraft(
      storage, runner, repo, stateAfterReduce,
      { mutation: resolved.mutations.get('patch')!, args: [goodDraftPatch] },
      draftRunOpts,
    );
    assert.equal(goodDraft.kind, 'laid', JSON.stringify(goodDraft));
    assert.equal(goodDraft.state.kind, 'composite', 'draft preserves $composite_record envelope');

    // Run `fn_open_count('open')` without draft vs with draft!
    // Committed 'open' rows: own(j-1, m-1) + plan(p-1, m-1) + erp(e-1) = 5
    const callOpts = { limits: { timeoutMs: 30_000, maxLogBytes: 65_536, maxResultBytes: 1_048_576 } };
    const savedCall = await functionCallUnkept(storage, runner, repo, 'ws-main', 'fn_open_count', {
      args: [variant('value', encodeBeast2For(StringType)('open'))],
      drafts: [],
    }, callOpts);
    assert.equal(savedCall.outcome.type, 'success', `expected success, got ${savedCall.outcome.type}`);
    assert.equal(decodeBeast2For(IntegerType)(savedCall.outcome.value.value), 5n);

    // With draft adding own('draft-open', status='open') -> 6!
    const draftedCall = await functionCallUnkept(storage, runner, repo, 'ws-main', 'fn_open_count', {
      args: [variant('value', encodeBeast2For(StringType)('open'))],
      drafts: [{ record: 'jobs', mutation: 'patch', args: [goodDraftPatch] }],
    }, callOpts);
    assert.equal(draftedCall.outcome.type, 'success', `expected success, got ${draftedCall.outcome.type}`);
    assert.equal(decodeBeast2For(IntegerType)(draftedCall.outcome.value.value), 6n);

    // 7. Dataflow task `count_open` reads expanded composite entry index (3 sources) + composite summary `merged`!
    const orch = new LocalOrchestrator(storage.runStates(repo));
    const started = await orch.start(storage, repo, 'ws-main', { runner });
    const run = await orch.wait(started);
    assert.equal(run.success, true, JSON.stringify(run));
    const taskOutRef = await storage.datasets.read(repo, 'ws-main', 'tasks/count_open/output');
    assert.ok(taskOutRef?.type === 'value');
    // 5 open entries + 1 open day-0 tile = 6n
    assert.equal(decodeBeast2For(IntegerType)(await readDatasetWhole(storage, repo, taskOutRef.value.hash)), 6n);

    // 8. `recordReindex` agrees byte-for-byte with maintained composite indexes (entry sources AND summary merged!)
    const reidx = await recordReindex(storage, runner, repo, 'ws-main', 'jobs', { actor: 'test:reidx2' });
    assert.equal(reidx.kind, 'committed', JSON.stringify(reidx));
    const stateBeforeReidx = await readRecordState(storage, repo, reduceRes.stateHash);
    const stateAfterReidx = await readRecordState(storage, repo, reidx.stateHash);
    assert.equal(stateBeforeReidx.kind, 'composite');
    assert.equal(stateAfterReidx.kind, 'composite');
    assert.deepEqual(
      [...stateAfterReidx.indexes.get('by_status')!.sources.entries()],
      [...stateBeforeReidx.indexes.get('by_status')!.sources.entries()],
      'maintained composite entry index sources === rebuilt byte-for-byte',
    );
    assert.deepEqual(
      [...stateAfterReidx.indexes.get('totals_by_status')!.sources.entries()],
      [...stateBeforeReidx.indexes.get('totals_by_status')!.sources.entries()],
      'maintained composite summary sources === rebuilt byte-for-byte',
    );
    assert.deepEqual(
      stateAfterReidx.indexes.get('totals_by_status')!.merged,
      stateBeforeReidx.indexes.get('totals_by_status')!.merged,
      'maintained composite summary merged === rebuilt byte-for-byte',
    );

    // 9. `recordSystemCommit` `$rollback` rolls back to `seedCommit.commitHash` cleanly
    const rollbackRes = await recordSystemCommit(storage, runner, repo, 'ws-main', 'jobs', {
      name: '$rollback',
      target: { commit: seedCommit.commitHash },
      actor: 'test:rollback',
    });
    assert.equal(rollbackRes.kind, 'committed', JSON.stringify(rollbackRes));
    const rolledState = await readRecordState(storage, repo, rollbackRes.stateHash);
    assert.equal(rolledState.kind, 'composite');
    assert.equal(rolledState.primary, stateSeeded.primary);

    // 10. `recordCompact` cleans up `$load.*.commit` slots while preserving `$compact` history root
    const refPreCompact = await storage.datasets.readVersioned(repo, 'ws-main', 'records/jobs');
    assert.ok(refPreCompact !== null && refPreCompact.ref.type === 'value');
    const versionsWithLoadSlot = new Map(refPreCompact.ref.value.versions);
    versionsWithLoadSlot.set('$load.erp.commit', 'f'.repeat(64));
    await storage.datasets.writeIf(
      repo, 'ws-main', 'records/jobs',
      variant('value', { hash: refPreCompact.ref.value.hash, versions: versionsWithLoadSlot }),
      refPreCompact.revision,
    );
    const compactRes = await recordCompact(storage, repo, 'ws-main', 'jobs', { actor: 'test:compact' });
    assert.equal(compactRes.kind, 'committed');
    const refPostCompact = await storage.datasets.read(repo, 'ws-main', 'records/jobs');
    assert.ok(refPostCompact?.type === 'value');
    assert.equal(refPostCompact.value.versions.has('$load.erp.commit'), false, '$load.*.commit cleaned on compact');
    const histAfterCompact = await recordHistory(storage, repo, 'ws-main', 'jobs', { limit: 10 });
    assert.equal(histAfterCompact.length, 1);
    assert.equal(histAfterCompact[0]!.commit.mutation, '$compact');
  });

  it('reconcileSummaryMerged brings totals summed, or changed in place, up to the record\'s, and sums them again where they refuse it', async () => {
    const resolved = await resolveRecord(storage, repo, 'ws-main', 'jobs');
    assert.ok(resolved !== null);
    const idxObjHash = resolved.indexes.get('totals_by_status')!;
    const idxObj = decodeBeast2For(RecordIndexObjectType)(await storage.objects.read(repo, idxObjHash));
    const SummaryKeyType = StructType({ ik: StructType({ on: StructType({ status: StringType }), tile: DateTimeType }), k: NullType });
    const SummaryType = DictType(SummaryKeyType, RecordSummaryTotalsType);
    const sumCmp = compareFor(SummaryKeyType);

    const tileA = { ik: { on: { status: 'open' }, tile: DAY_0 }, k: null };
    const tileB = { ik: { on: { status: 'done' }, tile: DAY_1 }, k: null };
    const mEmpty = await datasetWrite(storage, repo, new SortedMap([], sumCmp), SummaryType);
    const m1 = await datasetWrite(storage, repo, new SortedMap([[tileA, { count: 2n, ms: 100n }]], sumCmp), SummaryType);
    const m2 = await datasetWrite(storage, repo, new SortedMap([[tileA, { count: 3n, ms: 200n }], [tileB, { count: 1n, ms: 50n }]], sumCmp), SummaryType);
    const m2Updated = await datasetWrite(storage, repo, new SortedMap([[tileA, { count: 5n, ms: 400n }], [tileB, { count: 1n, ms: 50n }]], sumCmp), SummaryType);

    // 1 non-empty source fast path
    const singleMerge = await mergeSummaryManifests(storage, runner, repo, idxObj, new Map([['erp', mEmpty], ['own', m1]]));
    assert.ok('merged' in singleMerge);
    assert.equal(singleMerge.merged, m1);

    // 2 non-empty sources merge
    const baseMerged = await mergeSummaryManifests(storage, runner, repo, idxObj, new Map([['erp', m1], ['own', m2]]));
    assert.ok('merged' in baseMerged);
    const decodedBase = decodeBeast2For(SummaryType)(await readDatasetWhole(storage, repo, baseMerged.merged));
    assert.deepEqual(decodedBase.get(tileA), { count: 5n, ms: 300n });
    assert.deepEqual(decodedBase.get(tileB), { count: 1n, ms: 50n });

    // `own` moved from m2 to m2Updated while a load of erp was made. Totals the load
    // summed follow what the other source's part moved by
    const latest = { sources: new Map([['erp', m1], ['own', m2Updated]]), merged: 'unread' };
    const wanted = await mergeSummaryManifests(storage, runner, repo, idxObj, latest.sources);
    assert.ok('merged' in wanted);
    const decodedRec = decodeBeast2For(SummaryType)(await readDatasetWhole(storage, repo, wanted.merged));
    assert.deepEqual(decodedRec.get(tileA), { count: 7n, ms: 500n });
    assert.deepEqual(decodedRec.get(tileB), { count: 1n, ms: 50n });
    const launched: string[] = [];
    const counted = {
      execute: (...args: Parameters<LocalTaskRunner['execute']>) => {
        launched.push(args[1]);
        return runner.execute(...args);
      },
    };
    const reconcile = (made: SummaryTotals, of: { sources: ReadonlyMap<string, string>; merged: string }) =>
      reconcileSummaryMerged(storage, counted, repo, 'totals_by_status', idxObj, made, of, 'erp');
    const summed = await reconcile({ kind: 'summed', merged: baseMerged.merged, sources: new Map([['erp', m1], ['own', m2]]) }, latest);
    assert.ok('merged' in summed);
    assert.equal(summed.merged, wanted.merged);
    assert.equal(launched.length, 1);
    // A second try of the same write goes on from them: nothing moved since, so nothing runs
    const again = await reconcile(summed.totals, latest);
    assert.ok('merged' in again);
    assert.deepEqual([again.merged, launched.length], [wanted.merged, 1]);

    // Totals the load changed in place follow what the record's own moved by, whatever
    // moved them: its sources are not looked at, and are not named here
    const erpChanged = await mergeSummaryManifests(storage, runner, repo, idxObj, new Map([['erp', m2], ['own', m2]]));
    const ownChanged = await mergeSummaryManifests(storage, runner, repo, idxObj, new Map([['erp', m1], ['own', m2Updated]]));
    const both = await mergeSummaryManifests(storage, runner, repo, idxObj, new Map([['erp', m2], ['own', m2Updated]]));
    assert.ok('merged' in erpChanged && 'merged' in ownChanged && 'merged' in both);
    const changed: SummaryTotals = { kind: 'changed', merged: erpChanged.merged, over: baseMerged.merged };
    const followed = await reconcile(changed, { sources: new Map(), merged: ownChanged.merged });
    assert.ok('merged' in followed);
    assert.deepEqual([followed.merged, followed.totals], [both.merged, { kind: 'changed', merged: both.merged, over: ownChanged.merged }]);
    // A load that changed no total leaves those the record holds now, and runs nothing
    launched.length = 0;
    const still = await reconcile({ kind: 'changed', merged: baseMerged.merged, over: baseMerged.merged }, { sources: new Map(), merged: ownChanged.merged });
    assert.ok('merged' in still);
    assert.deepEqual([still.merged, launched.length], [ownChanged.merged, 0]);

    // Totals that refuse the change were wrong: they are summed again from each source's own
    const refused = await reconcile({ kind: 'changed', merged: mEmpty, over: baseMerged.merged }, { sources: latest.sources, merged: m1 });
    assert.ok('merged' in refused);
    assert.deepEqual([refused.merged, refused.totals.kind], [wanted.merged, 'summed']);

    // INTEGER_MAX overflow refusal
    const MAX_INT = 9_223_372_036_854_775_807n;
    const mHuge = await datasetWrite(storage, repo, new SortedMap([[tileA, { count: MAX_INT, ms: 1n }]], sumCmp), SummaryType);
    const overflow = await mergeSummaryManifests(storage, runner, repo, idxObj, new Map([['erp', mHuge], ['own', m1]]));
    assert.ok('failure' in overflow);
  });

  it('migrates a composite record across rows and value migrations while preserving per-source splits and indexes', async () => {
    const RowV1 = StructType({ status: StringType, hours: IntegerType });
    const RowV2 = StructType({ status: StringType, hours: IntegerType, note: StringType });
    const RowV3 = StructType({ status: StringType, hours: IntegerType, note: StringType, priority: IntegerType });

    const jobsV1 = e3.recordComposite('mjobs', RowV1, {
      sources: (source) => ({
        erp: source.load(StringType, ArrayType(DeliveryRow), () => {}),
        own: source.mutations(StringType),
      }),
      initial: { own: new Map([['k1', { status: 'open', hours: 5n }]]) },
      indexes: (index) => ({ by_status: index.on(['status']) }),
    });
    const zipV1 = join(tempDir, 'mig-v1.zip');
    await e3.export(e3.package('mig_comp', '1.0.0', jobsV1), zipV1);
    await packageImport(storage, repo, zipV1);
    await workspaceCreate(storage, repo, 'ws-mig');
    await workspaceDeploy(storage, repo, 'ws-mig', 'mig_comp', '1.0.0', { runner });

    // Seed an external erp row before migrating
    const r1 = await storage.datasets.read(repo, 'ws-mig', 'records/mjobs');
    assert.ok(r1?.type === 'value');
    const st1 = await readRecordState(storage, repo, r1.value.hash);
    assert.equal(st1.kind, 'composite');
    const erpV1Hash = await datasetWrite(
      storage, repo,
      new SortedMap([[variant('erp', 'e1'), { status: 'closed', hours: 2n }]], compareFor(jobsV1.type.key)),
      jobsV1.type,
    );
    const splicedV1 = await splicePrimaryManifest(storage, repo, new Map([...st1.sources, ['erp', erpV1Hash]]), toEastTypeValue(jobsV1.type));
    const seedRes = await recordSystemCommit(storage, runner, repo, 'ws-mig', 'mjobs', {
      name: '$restore',
      target: { state: splicedV1, applied: [] },
      actor: 'test:seed',
    });
    assert.equal(seedRes.kind, 'committed', JSON.stringify(seedRes));

    // Deploy v2 with `rows` migration (RowV1 -> RowV2) and `value` migration (RowV2 -> RowV3)
    const KeyType = VariantType({ erp: StringType, own: StringType });
    const StateV2 = DictType(KeyType, RowV2);
    const StateV3 = DictType(KeyType, RowV3);
    const jobsV2 = e3.recordComposite('mjobs', RowV3, {
      sources: (source) => ({
        erp: source.load(StringType, ArrayType(DeliveryRow), () => {}),
        own: source.mutations(StringType),
      }),
      indexes: (index) => ({ by_status: index.on(['status']) }),
      migrations: (migration) => [
        migration.rows('add_note', East.function([KeyType, RowV1], RowV2, (_$, _k, r) => ({
          status: r.status, hours: r.hours, note: 'migrated',
        }))),
        migration.value('add_priority', East.function([StateV2], StateV3, ($, s) => {
          const out = $.let(new Map<ValueTypeOf<typeof KeyType>, ValueTypeOf<typeof RowV3>>(), StateV3);
          $.for(s, ($, row, k) => {
            $(out.insert(k, { status: row.status, hours: row.hours, note: row.note, priority: row.hours.multiply(2n) }));
          });
          return out;
        })),
      ],
    });
    const zipV2 = join(tempDir, 'mig-v2.zip');
    await e3.export(e3.package('mig_comp', '2.0.0', jobsV2), zipV2);
    await packageImport(storage, repo, zipV2);
    await workspaceDeploy(storage, repo, 'ws-mig', 'mig_comp', '2.0.0', { runner });

    const r2 = await storage.datasets.read(repo, 'ws-mig', 'records/mjobs');
    assert.ok(r2?.type === 'value');
    const st2 = await readRecordState(storage, repo, r2.value.hash);
    assert.equal(st2.kind, 'composite');
    const decodedOwn = decodeBeast2For(StateV3)(await readDatasetWhole(storage, repo, st2.sources.get('own')!));
    const decodedErp = decodeBeast2For(StateV3)(await readDatasetWhole(storage, repo, st2.sources.get('erp')!));
    assert.deepEqual(decodedOwn.get(variant('own', 'k1')), { status: 'open', hours: 5n, note: 'migrated', priority: 10n });
    assert.deepEqual(decodedErp.get(variant('erp', 'e1')), { status: 'closed', hours: 2n, note: 'migrated', priority: 4n });
    // Verify per-source entry index rebuilt cleanly on migrated data
    const idxOwn = (await readManifest(storage, repo, st2.indexes.get('by_status')!.sources.get('own')!))!;
    const idxErp = (await readManifest(storage, repo, st2.indexes.get('by_status')!.sources.get('erp')!))!;
    assert.equal(manifestElementCount(idxOwn), 1);
    assert.equal(manifestElementCount(idxErp), 1);

    // Confirm writeRecordState round-trip on composite state
    assert.equal(await writeRecordState(storage, repo, st2), r2.value.hash);
  });

  it('adversarial regressions: rebase maxAttempts, reconcileSummaryMerged source change, plain<->composite deploy & $reset, $restore validation, draft invalid polling, 0-solution draft refusal, and GC spoofed struct', async () => {
    // 1. GC graph treats a user struct sharing $composite_record field names with wrong types as a leaf (never crashes).
    const SpoofedType = StructType({
      kind: StringType,
      primary: StringType,
      sources: IntegerType,
      indexes: IntegerType,
    });
    const spoofHash = await storage.objects.write(repo, encodeBeast2For(SpoofedType)({
      kind: '$composite_record',
      primary: 'not-a-hash',
      sources: 42n,
      indexes: 99n,
    }));
    const reachable = await markReachable((h) => storage.objects.read(repo, h).catch(() => null), new Set([spoofHash]));
    assert.ok(reachable.has(spoofHash));
    assert.equal(reachable.size, 1);

    // 2. Deploy plain <-> composite transitions: refused under fail/migrate, reset cleanly under --schema=reset,
    //    and `$reset` clears pre-reset `$load.*` / `$pending` version slots!
    const AdvRow = StructType({
      status: StringType,
      hours: IntegerType,
      start: OptionType(DateTimeType),
      end: OptionType(DateTimeType),
    });
    const AdvKey = VariantType({ erp: StringType, own: StringType });
    const AdvState = DictType(AdvKey, AdvRow);
    const advRow = (status: string, hours: bigint) => ({ status, hours, start: some(DAY_0), end: some(DAY_0_END) });

    const compRec = e3.recordComposite('trans_jobs', AdvRow, {
      sources: (source) => ({
        erp: source.load(StringType, ArrayType(DeliveryRow), () => {}),
        own: source.mutations(StringType),
      }),
      initial: { own: new Map([['j1', advRow('open', 4n)]]) },
      indexes: (index) => ({
        by_status: index.on(['status']),
        totals: index.totals({ on: ['status'], from: 'start', to: 'end', tile: 'day' }),
      }),
      mutations: (mutation) => ({ patch: mutation.patch() }),
    });
    const plainRec = e3.record('trans_jobs', AdvState, {
      initial: new SortedMap([[variant('own', 'j1'), advRow('open', 4n)]], compareFor(AdvKey)),
      indexes: (index) => ({ by_status: index.on(['status']) }),
    });
    const externalOnlyRec = e3.recordComposite('ext_only', AdvRow, {
      sources: (source) => ({
        erp: source.load(StringType, ArrayType(DeliveryRow), () => {}),
      }),
    });
    // SDK rejects declaring a mutation on an external-only composite record at author time.
    assert.throws(
      () => e3.recordComposite('ext_only_bad', AdvRow, {
        sources: (source) => ({ erp: source.load(StringType, ArrayType(DeliveryRow), () => {}) }),
        mutations: (mutation) => ({ patch: mutation.patch() }),
      }),
      /declares no solution/i,
    );
    const readJobsFn = e3.function('read_trans_jobs', {
      inputs: [compRec],
      args: [],
      output: IntegerType,
      drafts: [compRec],
    }, (_$, s) => s.size());
    const extraMissing = e3.input('extra_missing', IntegerType);
    const taskWithExpandedIndex = e3.task('use_comp_index', {
      inputs: [compRec, e3.index(compRec.indexes.by_status), extraMissing],
      output: IntegerType,
    }, ($, s, byStatus, extra) => s.size().add(byStatus.of('open').collect($).size()).add(extra));

    const compZip = join(tempDir, 'adv-comp.zip');
    await e3.export(e3.package('adv_trans', '1.0.0', compRec, externalOnlyRec, readJobsFn, extraMissing, taskWithExpandedIndex), compZip);
    const plainZip = join(tempDir, 'adv-plain.zip');
    await e3.export(e3.package('adv_trans', '2.0.0', plainRec), plainZip);

    await packageImport(storage, repo, compZip);
    await packageImport(storage, repo, plainZip);
    await workspaceCreate(storage, repo, 'ws-adv');
    await workspaceDeploy(storage, repo, 'ws-adv', 'adv_trans', '1.0.0', { runner });

    // 2b. Dataflow task reading composite record + expanded composite entry index + unassigned input
    //     reports the exact unassigned input path without misindexing `task.inputs`.
    const orch = new LocalOrchestrator(storage.runStates(repo));
    const startedMissing = await orch.start(storage, repo, 'ws-adv', { runner });
    const dfMissing = await orch.wait(startedMissing);
    assert.equal(dfMissing.waiting, 1);
    const runState = await storage.runStates(repo).read(repo, 'ws-adv', dfMissing.runId);
    assert.ok(runState !== null);
    const missingTask = runState.tasks.get('use_comp_index');
    assert.ok(missingTask !== undefined);
    assert.equal(missingTask.status, 'waiting');
    // Directly exercise `stepPrepareTask` to prove unassigned-index mapping resolves
    // from `TaskObject.inputs` (not deduplicated `task.inputs`).
    const prepared = await stepPrepareTask(storage, runState, 'use_comp_index');
    assert.equal(prepared.kind, 'waiting');
    assert.deepEqual(prepared.unassigned, ['.inputs.extra_missing']);

    // 3. Runtime defense-in-depth: `recordDraftMutation` refuses any draft on a 0-solution-source composite record.
    const extResolved = (await resolveRecord(storage, repo, 'ws-adv', 'ext_only'))!;
    const compResolved = (await resolveRecord(storage, repo, 'ws-adv', 'trans_jobs'))!;
    const extDraftRefusal = await recordDraftMutation(
      storage, repo,
      { mutations: compResolved.mutations, indexes: extResolved.indexes, sources: extResolved.sources },
      'ext_only', 'patch', [],
    );
    assert.ok('invalid' in extDraftRefusal);
    assert.match(extDraftRefusal.invalid, /declares no solution sources/i);

    // 4. Kept functionCall with external-source draft `invalid` returns identical `{ inputs: [], drafts: [] }`
    //    across synchronous run, polled `functionCallResult`, and unkept `functionCallUnkept`.
    const badPatch = encodeBeast2For(PatchType(AdvState))(variant('patch', new SortedMap([
      [variant('erp', 'e9'), variant('insert', advRow('open', 1n))],
    ], compareFor(AdvKey))));
    const filedBadDraft = await functionCallStart(storage, repo, 'ws-adv', 'read_trans_jobs', {
      args: [],
      runner: none,
      limits: none,
      drafts: [{ record: 'trans_jobs', mutation: 'patch', args: [badPatch] }],
    }, { caller: 'test:adv' });
    assert.equal(filedBadDraft.call.state.type, 'running');
    const ranBadDraft = await functionCallRun(storage, runner, repo, 'ws-adv', filedBadDraft.call.id);
    assert.ok(ranBadDraft.job !== null && ranBadDraft.result !== null);
    assert.equal(ranBadDraft.job.call.state.type, 'invalid');
    const polledResult = await functionCallResult(storage, repo, ranBadDraft.job);
    assert.equal(polledResult.outcome.type, 'invalid');
    assert.deepEqual(ranBadDraft.result.inputs, []);
    assert.deepEqual(ranBadDraft.result.drafts, []);
    assert.deepEqual(polledResult.inputs, []);
    assert.deepEqual(polledResult.drafts, []);
    const unkeptBadDraft = await functionCallUnkept(storage, runner, repo, 'ws-adv', 'read_trans_jobs', {
      args: [],
      drafts: [{ record: 'trans_jobs', mutation: 'patch', args: [badPatch] }],
    }, { limits: { timeoutMs: 30_000, maxLogBytes: 65_536, maxResultBytes: 1_048_576 } });
    assert.equal(unkeptBadDraft.outcome.type, 'invalid');
    assert.deepEqual(unkeptBadDraft.inputs, []);
    assert.deepEqual(unkeptBadDraft.drafts, []);

    // 5. `recordMutate` sparse-patch rebase strictly honors `maxAttempts` across inner rebase conflicts.
    let writeIfCalls = 0;
    const conflictDatasets = new Proxy(storage.datasets, {
      get(target, prop, receiver) {
        const val = Reflect.get(target, prop, receiver) as unknown;
        if (prop === 'writeIf' && typeof val === 'function') {
          return async (..._args: unknown[]) => {
            writeIfCalls++;
            throw new DatasetRefConflictError('ws-adv', 'records/trans_jobs', '1', '2');
          };
        }
        return typeof val === 'function' ? (val as (...a: unknown[]) => unknown).bind(target) : val;
      },
    });
    const conflictStorage = new Proxy(storage, {
      get(target, prop, receiver) {
        if (prop === 'datasets') return conflictDatasets;
        const val = Reflect.get(target, prop, receiver) as unknown;
        return typeof val === 'function' ? (val as (...a: unknown[]) => unknown).bind(target) : val;
      },
    });
    const ownPatch = encodeBeast2For(PatchType(AdvState))(variant('patch', new SortedMap([
      [variant('own', 'j2'), variant('insert', advRow('open', 3n))],
    ], compareFor(AdvKey))));
    const conflictOut = await recordMutate(conflictStorage, runner, repo, 'ws-adv', 'trans_jobs', 'patch', [ownPatch], {
      actor: 'test:adv',
      maxAttempts: 3,
      maxRetryMs: 10_000,
    });
    assert.equal(conflictOut.kind, 'conflict');
    assert.equal(conflictOut.attempts, 3);
    assert.equal(writeIfCalls, 3, 'inner rebase loop must count every CAS attempt against maxAttempts');

    // 6. `$restore` refuses composite state whose `primary` disagrees with `splicePrimaryManifest(sources)`,
    //    and rebuilds a summary index whose `merged` is `none`.
    const liveRef = await storage.datasets.read(repo, 'ws-adv', 'records/trans_jobs');
    assert.ok(liveRef?.type === 'value');
    const liveSt = await readRecordState(storage, repo, liveRef.value.hash);
    assert.equal(liveSt.kind, 'composite');
    const badPrimaryState = await writeRecordState(storage, repo, {
      kind: 'composite',
      primary: liveSt.sources.get('erp')!, // empty erp manifest != spliced(erp, own)
      sources: liveSt.sources,
      indexes: liveSt.indexes,
    });
    const badRestore = await recordSystemCommit(storage, runner, repo, 'ws-adv', 'trans_jobs', {
      name: '$restore',
      target: { state: badPrimaryState, applied: [] },
      actor: 'test:adv',
    });
    assert.equal(badRestore.kind, 'invalid');
    assert.match(badRestore.message, /does not match spliced sources/);

    const missingMergedIndexes = new Map(liveSt.indexes);
    const origTotals = liveSt.indexes.get('totals')!;
    missingMergedIndexes.set('totals', { index: origTotals.index, sources: origTotals.sources, merged: none });
    const missingMergedState = await writeRecordState(storage, repo, {
      kind: 'composite',
      primary: liveSt.primary,
      sources: liveSt.sources,
      indexes: missingMergedIndexes,
    });
    const fixedRestore = await recordSystemCommit(storage, runner, repo, 'ws-adv', 'trans_jobs', {
      name: '$restore',
      target: { state: missingMergedState, applied: [] },
      actor: 'test:adv',
    });
    assert.equal(fixedRestore.kind, 'committed', JSON.stringify(fixedRestore));
    const afterRestoreSt = await readRecordState(storage, repo, fixedRestore.stateHash);
    assert.equal(afterRestoreSt.kind, 'composite');
    assert.equal(afterRestoreSt.indexes.get('totals')!.merged.type, 'some', '$restore must rebuild summary index missing merged');

    // 7. `reconcileSummaryMerged` sums again when the written source moved or the source set differs.
    const resRec = (await resolveRecord(storage, repo, 'ws-adv', 'trans_jobs'))!;
    const totalsIdxObj = decodeBeast2For(RecordIndexObjectType)(await storage.objects.read(repo, resRec.indexes.get('totals')!));
    const totalsSources = afterRestoreSt.indexes.get('totals')!.sources;
    const totalsMerged = afterRestoreSt.indexes.get('totals')!.merged;
    assert.equal(totalsMerged.type, 'some');
    const fallbackReconciled = await reconcileSummaryMerged(
      storage, runner, repo, 'totals', totalsIdxObj,
      // Another source set than the record's
      { kind: 'summed', merged: totalsMerged.value, sources: new Map([['own', totalsSources.get('own')!]]) },
      { sources: totalsSources, merged: totalsMerged.value },
      'own',
    );
    assert.ok('merged' in fallbackReconciled);
    assert.equal(fallbackReconciled.merged, totalsMerged.value);

    // 8. Inject `$load.erp.commit` + `$pending` onto the composite record ref, then verify:
    //    - composite -> plain deploy is refused under default schema policy
    //    - composite -> plain deploy under `--schema=reset` succeeds, unwraps to plain, and clears `$load.*` / `$pending`!
    const preResetRef = await storage.datasets.read(repo, 'ws-adv', 'records/trans_jobs');
    assert.ok(preResetRef?.type === 'value');
    const dirtyVersions = new Map(preResetRef.value.versions);
    dirtyVersions.set('$load.erp.commit', 'a'.repeat(64));
    dirtyVersions.set('$pending', 'erp');
    await storage.datasets.write(repo, 'ws-adv', 'records/trans_jobs', variant('value', {
      hash: preResetRef.value.hash,
      versions: dirtyVersions,
    }));

    await assert.rejects(
      () => workspaceDeploy(storage, repo, 'ws-adv', 'adv_trans', '2.0.0', { runner }),
      /composite.*plain|plain.*composite/,
    );
    await workspaceDeploy(storage, repo, 'ws-adv', 'adv_trans', '2.0.0', { runner, schema: 'reset', allowDropRecords: true });
    const postResetRef = await storage.datasets.read(repo, 'ws-adv', 'records/trans_jobs');
    assert.ok(postResetRef?.type === 'value');
    assert.equal(postResetRef.value.versions.has('$load.erp.commit'), false, '$reset must clear $load.*.commit');
    assert.equal(postResetRef.value.versions.has('$pending'), false, '$reset must clear $pending');
    const postResetSt = await readRecordState(storage, repo, postResetRef.value.hash);
    assert.equal(postResetSt.kind, 'plain', 'reset composite -> plain must hold plain record state');
  });

  // The other writer's row, which moves the summary's merged manifest too, so the
  // rebase adds what the patch moved of the totals to the one it finds; or
  // is on no day and moves it not at all, so the rebase keeps the one the patch
  // left. Totals the cache serves may have lost their record to gc since, and
  // what they are made of with it: the rebase makes them again
  for (const [other, ws, planRow, relaunched, collected] of [
    ['moved the same totals', 'ws-rebase', job('open', 5n, 1), ['a patch task'], false],
    ['moved no total', 'ws-rebase-still', job('open', 5n, null), [], false],
    ['moved the same totals, whose sum the cache serves with an object gone,', 'ws-rebase-served', job('open', 5n, 1), ['a patch task', 'a patch task'], true],
  ] as const) it(`commits a patch that lost its first swing to a writer that ${other} by rebasing it, its program not run again and every object its commit reaches stored`, async () => {
    const rebaseJobs = e3.recordComposite('rebase_jobs', JobRow, {
      sources: (source) => ({
        erp: source.load(StringType, ArrayType(DeliveryRow), () => {}),
        own: source.mutations(StringType),
        plan: source.mutations(StringType),
      }),
      initial: {
        own: new Map([['j-1', job('open', 4n, 0)]]),
        plan: new Map([['p-1', job('open', 2n, 0)]]),
      },
      indexes: (index) => ({
        by_status: index.on(['status']),
        totals_by_status: index.totals({ on: ['status'], from: 'start', to: 'end', tile: 'day' }),
      }),
      mutations: (mutation) => ({ patch: mutation.patch() }),
    });
    const zip = join(tempDir, `${ws}.zip`);
    await e3.export(e3.package(ws, '1.0.0', rebaseJobs), zip);
    await packageImport(storage, repo, zip);
    await workspaceCreate(storage, repo, ws);
    await workspaceDeploy(storage, repo, ws, ws, '1.0.0', { runner });

    const TableType = rebaseJobs.type;
    const KeyType = rebaseJobs.type.key;
    const keyCmp = compareFor(KeyType);
    const insert = (key: ValueTypeOf<typeof KeyType>, row: JobRowVal): Uint8Array =>
      encodeBeast2For(PatchType(TableType))(variant('patch', new SortedMap([[key, variant('insert', row)]], keyCmp)));
    // On a day the initial rows are not, so it moves the summary's merged
    // manifest; under a key of this workspace's own, since the cache answers for
    // a program that ran over the other's
    const ownKey = variant('own', ws);
    const ownRow = job('open', 3n, 1);

    // The mutation's first swing is lost to another writer's patch of another
    // part of the record, committed just before it
    let swings = 0;
    /** What each launch was: a mutation of the record, or a task, by the kind of
     *  its output. */
    const launches: string[] = [];
    let launchesAtFirstSwing: number | undefined;
    const racedDatasets = new Proxy(storage.datasets, {
      get(target, prop, receiver) {
        const val = Reflect.get(target, prop, receiver) as unknown;
        if (prop === 'writeIf' && typeof val === 'function') {
          return async (...args: unknown[]) => {
            swings++;
            if (swings === 1) {
              launchesAtFirstSwing = launches.length;
              const theirs = await recordMutate(storage, runner, repo, ws, 'rebase_jobs', 'patch', [insert(variant('plan', 'p-2'), planRow)], { actor: 'test:other' });
              assert.equal(theirs.kind, 'committed', JSON.stringify(theirs));
            }
            return (val as (...a: unknown[]) => unknown).apply(target, args);
          };
        }
        return typeof val === 'function' ? (val as (...a: unknown[]) => unknown).bind(target) : val;
      },
    });
    const racedStorage = new Proxy(storage, {
      get(target, prop, receiver) {
        if (prop === 'datasets') return racedDatasets;
        const val = Reflect.get(target, prop, receiver) as unknown;
        return typeof val === 'function' ? (val as (...a: unknown[]) => unknown).bind(target) : val;
      },
    });
    // What the mutation launches, so a rerun of its program shows
    const heard = Object.create(runner, {
      execute: {
        value: async (...args: Parameters<LocalTaskRunner['execute']>) => {
          const { output } = decodeBeast2For(TaskObjectType)(await storage.objects.read(repo, args[1]));
          const first = launches.push(`a ${output.kind.type} task`) === launchesAtFirstSwing! + 1;
          if (collected && first) {
            // Launched before, over the same totals: its record answers this
            // one, and gc has taken what it made
            const before = await runner.execute(...args);
            const { readObject } = gcObjectReaders(storage, repo);
            const held = await markReachable(readObject, new Set([args[2][0]!]));
            const made = [...await markReachable(readObject, new Set([before.outputHash!]))].filter((hash) => !held.has(hash));
            assert.ok(made.length > 0, 'the launch made something');
            for (const hash of made) rmSync(objectPath(repo, hash));
            const served = await runner.execute(...args);
            assert.deepEqual([served.cached, served.outputHash], [true, before.outputHash], 'the cache serves the totals');
            return served;
          }
          return runner.execute(...args);
        },
      },
      executeMutation: {
        value: (...args: Parameters<LocalTaskRunner['executeMutation']>) => {
          launches.push(`a ${args[1].targets.kind} record`);
          return runner.executeMutation(...args);
        },
      },
    }) as LocalTaskRunner;

    const out = await recordMutate(racedStorage, heard, repo, ws, 'rebase_jobs', 'patch', [insert(ownKey, ownRow)], { actor: 'test:rebased' });
    assert.ok(out.kind === 'committed', JSON.stringify(out));
    assert.equal(swings, 2, 'the first swing is lost and the rebase\'s wins');
    assert.deepEqual(launches.slice(0, launchesAtFirstSwing), ['a composite record'], 'the program was launched before the first swing');
    assert.deepEqual(launches.slice(launchesAtFirstSwing), relaunched,
      'the program is not run again: the rebase changes the totals both writers moved, the record\'s one summary, and nothing else');

    // A fresh handle on the repository sees every object the committed ref
    // names, and the value both writers made
    const fresh = new LocalStorage(dirname(repo));
    const ref = await fresh.datasets.read(repo, ws, 'records/rebase_jobs');
    assert.ok(ref?.type === 'value');
    assert.equal(ref.value.hash, out.stateHash);
    assert.equal(await touchReachable(fresh, repo, [out.commitHash]), true, 'every object the commit reaches is stored');
    const reachable = [...await markReachable(gcObjectReaders(fresh, repo).readObject, new Set([out.commitHash]))];
    assert.ok(reachable.includes(out.stateHash));
    const stored = await fresh.objects.touch(repo, reachable);
    assert.deepEqual(reachable.filter((_, i) => !stored[i]), [], 'no object the commit reaches is missing');

    const state = await readRecordState(fresh, repo, ref.value.hash);
    assert.ok(state.kind === 'composite');
    const value = decodeBeast2For(TableType)(await readDatasetWhole(fresh, repo, state.primary));
    const expected = new SortedMap([
      [variant('own', 'j-1'), job('open', 4n, 0)],
      [ownKey, ownRow],
      [variant('plan', 'p-1'), job('open', 2n, 0)],
      [variant('plan', 'p-2'), planRow],
    ], keyCmp);
    assert.ok(equalFor(TableType)(value, expected), 'the record holds both writers\' rows');
    const report = await verifyRecord(fresh, repo, ws, 'rebase_jobs', { tier: 'equivalence' });
    assert.deepEqual(report.issues, [], 'its indexes and its totals are those of a rebuild');
  });

  it('names a spliced primary without storing it: a Save stores it in its commit\'s batch, before the ref, and a draft as it answers', async () => {
    // Two sources that hold rows: spliced, they are a manifest neither source's is
    const batchJobs = e3.recordComposite('batch_jobs', JobRow, {
      sources: (source) => ({
        erp: source.load(StringType, ArrayType(DeliveryRow), () => {}),
        own: source.mutations(StringType),
        plan: source.mutations(StringType),
      }),
      initial: {
        own: new Map([['j-1', job('open', 4n, 0)]]),
        plan: new Map([['p-1', job('open', 2n, 0)]]),
      },
      indexes: (index) => ({ by_status: index.on(['status']) }),
      mutations: (mutation, { state, edit }) => ({
        patch: mutation.patch(),
        add: mutation.edit(East.function([state, StringType, IntegerType, edit], NullType, ($, _s, id, hours, emit) => {
          $(emit.set(variant('own', id), { status: 'open', hours, start: some(DAY_0), end: some(DAY_0_END) }));
        })),
      }),
    });
    const zip = join(tempDir, 'composite-batch.zip');
    await e3.export(e3.package('composite_batch', '1.0.0', batchJobs), zip);
    await packageImport(storage, repo, zip);
    await workspaceCreate(storage, repo, 'ws-batch');
    await workspaceDeploy(storage, repo, 'ws-batch', 'composite_batch', '1.0.0', { runner });

    const TableType = batchJobs.type;
    const keyCmp = compareFor(batchJobs.type.key);
    const ref0 = await storage.datasets.read(repo, 'ws-batch', 'records/batch_jobs');
    assert.ok(ref0?.type === 'value');
    const state0 = await readRecordState(storage, repo, ref0.value.hash);
    assert.ok(state0.kind === 'composite');

    // A splice named and not stored: its one object, written, is the manifest
    // splicePrimaryManifest stores
    const ownMoved = await datasetWrite(storage, repo, new SortedMap([[variant('own', 'named-only'), job('open', 9n, 1)]], keyCmp), TableType);
    const movedSources = new Map([...state0.sources, ['own', ownMoved]]);
    const splice = await primarySplice(storage, repo, movedSources, toEastTypeValue(TableType));
    assert.deepEqual(splice.objects.map((object) => object.hash), [splice.hash], 'a source holds a segment: the manifest alone');
    assert.deepEqual(await storage.objects.touch(repo, [splice.hash]), [false], 'named, and not stored');
    assert.equal(await splicePrimaryManifest(storage, repo, movedSources, toEastTypeValue(TableType)), splice.hash);
    assert.deepEqual(await storage.objects.touch(repo, [splice.hash]), [true]);
    // No source holds a segment: the canonical header is stored before the manifest that names it
    const empty = await datasetWrite(storage, repo, new SortedMap([], keyCmp), TableType);
    const emptySplice = await primarySplice(storage, repo, new Map([['erp', empty], ['own', empty], ['plan', empty]]), toEastTypeValue(TableType));
    assert.equal(emptySplice.objects.length, 2);
    assert.equal(emptySplice.objects[1]!.hash, emptySplice.hash);
    assert.equal((await readManifest(storage, repo, empty))!.header, emptySplice.objects[0]!.hash);

    // Every write of objects a Save makes, as the store answered it, and how
    // many it had made when it swung the ref
    const writes: Array<{ batch: boolean; hashes: readonly string[] }> = [];
    let writesAtSwing: number | undefined;
    const recordedObjects = new Proxy(storage.objects, {
      get(target, prop, receiver) {
        const val = Reflect.get(target, prop, receiver) as unknown;
        if (typeof val !== 'function') return val;
        if (prop !== 'write' && prop !== 'writeMany') return (val as (...a: unknown[]) => unknown).bind(target);
        return async (...args: unknown[]) => {
          const answered = await (val as (...a: unknown[]) => Promise<string | string[]>).apply(target, args);
          writes.push(typeof answered === 'string' ? { batch: false, hashes: [answered] } : { batch: true, hashes: [...answered] });
          return answered;
        };
      },
    });
    const recordedDatasets = new Proxy(storage.datasets, {
      get(target, prop, receiver) {
        const val = Reflect.get(target, prop, receiver) as unknown;
        if (typeof val !== 'function') return val;
        if (prop !== 'writeIf') return (val as (...a: unknown[]) => unknown).bind(target);
        return (...args: unknown[]) => {
          writesAtSwing ??= writes.length;
          return (val as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    });
    const recorded = new Proxy(storage, {
      get(target, prop, receiver) {
        if (prop === 'objects') return recordedObjects;
        if (prop === 'datasets') return recordedDatasets;
        const val = Reflect.get(target, prop, receiver) as unknown;
        return typeof val === 'function' ? (val as (...a: unknown[]) => unknown).bind(target) : val;
      },
    });

    const out = await recordMutate(
      recorded, runner, repo, 'ws-batch', 'batch_jobs', 'add',
      [encodeBeast2For(StringType)('j-2'), encodeBeast2For(IntegerType)(7n)],
      { actor: 'test:batch' },
    );
    assert.ok(out.kind === 'committed', JSON.stringify(out));
    const state = await readRecordState(storage, repo, out.stateHash);
    assert.ok(state.kind === 'composite');
    assert.notEqual(state.primary, state0.primary, 'the Save spliced a primary of its own');
    const stored = writes.flatMap((write, at) => (write.hashes.includes(state.primary) ? [{ at, write }] : []));
    assert.equal(stored.length, 1, 'the spliced primary goes to the store once');
    assert.equal(stored[0]!.write.batch, true, 'in a batch, and no write of its own');
    assert.ok(stored[0]!.write.hashes.includes(out.stateHash), 'with the state object that names it');
    assert.ok(stored[0]!.write.hashes.includes(out.commitHash), 'and the commit');
    assert.ok(writesAtSwing !== undefined && stored[0]!.at < writesAtSwing, 'before the ref names the commit');

    // A fresh handle reads what the Save committed
    const fresh = new LocalStorage(dirname(repo));
    assert.equal(await touchReachable(fresh, repo, [out.commitHash]), true, 'every object the commit reaches is stored');
    const saved = new SortedMap([
      [variant('own', 'j-1'), job('open', 4n, 0)],
      [variant('own', 'j-2'), job('open', 7n, 0)],
      [variant('plan', 'p-1'), job('open', 2n, 0)],
    ], keyCmp);
    assert.ok(equalFor(TableType)(decodeBeast2For(TableType)(await readDatasetWhole(fresh, repo, state.primary)), saved));

    // A draft commits nothing, so the primary its state names is stored as it answers
    const resolved = (await resolveRecord(storage, repo, 'ws-batch', 'batch_jobs'))!;
    const draft = encodeBeast2For(PatchType(TableType))(variant('patch', new SortedMap([
      [variant('own', 'j-3'), variant('insert', job('open', 1n, 0))],
    ], keyCmp)));
    const laid = await recordLayDraft(
      storage, runner, repo, state,
      { mutation: resolved.mutations.get('patch')!, args: [draft] },
      { timeoutMs: 30_000, maxLogBytes: 65_536, declaredIndexes: resolved.indexes },
    );
    assert.ok(laid.kind === 'laid', JSON.stringify(laid));
    assert.ok(laid.state.kind === 'composite');
    assert.notEqual(laid.state.primary, state.primary);
    assert.deepEqual(await fresh.objects.touch(repo, [laid.state.primary]), [true], 'the draft\'s spliced primary is stored');
    const drafted = new SortedMap([...saved, [variant('own', 'j-3'), job('open', 1n, 0)]], keyCmp);
    assert.ok(equalFor(TableType)(decodeBeast2For(TableType)(await readDatasetWhole(fresh, repo, laid.state.primary)), drafted));
  });
});
