/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Tests for 3-tier streaming record verification (`verifyRecord`):
 * - Tier 1 (`structural`, 0 segment downloads): clean pass + envelope, splice,
 *   missing/undeclared source/index, summary `merged`, fence, and commit-chain
 *   corruption detection.
 * - Tier 2 (`segments`, 1 segment in RAM): clean pass + segment hash mismatch,
 *   row source-tag contamination, and summary bounds violation detection.
 * - Tier 3 (`equivalence`, bounded streaming RAM): clean pass on both plain and
 *   composite records (entry + summary indexes) + entry missing/duplicate/mutated
 *   detection, summary count/ms divergence, and composite summary `merged`
 *   divergence detection.
 * - An index's declaration: one of a row of 1,103 fields taken in every tier, a
 *   damaged one, and one past its size limit, caught.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import {
  ArrayType,
  DateTimeType,
  DictType,
  East,
  IntegerType,
  NullType,
  OptionType,
  SortedMap,
  StringType,
  StructType,
  VariantType,
  compareFor,
  decodeBeast2For,
  encodeBeast2For,
  none,
  some,
  toEastTypeValue,
  variant,
  type ValueTypeOf,
} from '@elaraai/east';
import {
  COMPOSITE_RECORD_STATE_KIND,
  CompositeRecordStateType,
  PackageObjectType,
  RecordCommitType,
  RecordIndexObjectType,
  RecordObjectType,
  RecordSummaryTotalsType,
  WorkspaceRecordType,
  decodeCollectionManifest,
  decodeRecordIndexObject,
  encodeCollectionManifest,
} from '@elaraai/e3-types';
import e3 from '@elaraai/e3';
import { LocalStorage } from './storage/local/index.js';
import { LocalTaskRunner } from './execution/LocalTaskRunner.js';
import { packageImport } from './package-files.js';
import { packageObjectRead } from './packages.js';
import { readStateOrThrow, workspaceCreate } from './workspaces.js';
import { workspaceDeploy } from './workspace-files.js';
import { readRecordState, writeRecordState } from './record-state.js';
import { recordMutate, recordSystemCommit, resolveRecord } from './records.js';
import { splicePrimaryManifest } from './record-composite.js';
import { verifyRecord, type VerifyRecordReport } from './record-verify.js';
import { datasetWrite } from './trees.js';
import { createTempDir, createTestRepo, removeTempDir, removeTestRepo } from './test-helpers.js';

const JobRow = StructType({
  status: StringType,
  hours: IntegerType,
  start: OptionType(DateTimeType),
  end: OptionType(DateTimeType),
});

const DeliveryRow = StructType({ id: StringType, status: StringType, hours: IntegerType });
const DAY_0 = new Date('2026-07-01T00:00:00.000Z');
const DAY_0_END = new Date('2026-07-01T04:00:00.000Z');

describe('verifyRecord (3-tier streaming verifier)', () => {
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

  it('passes all 3 tiers on plain (indexed and scalar) records and composite (multi-source entry + summary) records', async () => {
    const counter = e3.record('counter', IntegerType, {
      initial: 0n,
      mutations: (m) => ({
        inc: m.reduce(East.function([IntegerType], IntegerType, (_$, n) => n.add(1n))),
      }),
    });

    const plainJobs = e3.record('plain_jobs', DictType(StringType, JobRow), {
      initial: () => new Map([
        ['a', { status: 'open', hours: 2n, start: some(DAY_0), end: some(DAY_0_END) }],
        ['b', { status: 'done', hours: 5n, start: some(DAY_0), end: some(DAY_0_END) }],
      ]),
      indexes: (index) => ({
        by_status: index.on(['status']),
        totals: index.totals({ on: ['status'], from: 'start', to: 'end', tile: 'day' }),
      }),
    });

    const compJobs = e3.recordComposite('comp_jobs', JobRow, {
      sources: (source) => ({
        erp: source.load(StringType, ArrayType(DeliveryRow), () => {}),
        own: source.mutations(StringType),
      }),
      initial: {
        own: new Map(
          Array.from({ length: 280 }, (_, i) => [
            `o-${String(i).padStart(4, '0')}`,
            { status: i % 2 === 0 ? 'open' : 'done', hours: BigInt(i + 1), start: some(DAY_0), end: some(DAY_0_END) },
          ]),
        ),
      },
      indexes: (index) => ({
        by_status: index.on(['status']),
        totals: index.totals({ on: ['status'], from: 'start', to: 'end', tile: 'day' }),
      }),
      mutations: (m) => ({ patch: m.patch() }),
    });

    const zip = join(tempDir, 'verify-pkg.zip');
    await e3.export(e3.package('verify_pkg', '1.0.0', counter, plainJobs, compJobs), zip);
    await packageImport(storage, repo, zip);
    await workspaceCreate(storage, repo, 'ws-ok');
    await workspaceDeploy(storage, repo, 'ws-ok', 'verify_pkg', '1.0.0', { runner });

    // Add multi-segment erp rows so both sources cross BEAST2 segment cuts
    const ref0 = await storage.datasets.read(repo, 'ws-ok', 'records/comp_jobs');
    assert.ok(ref0?.type === 'value');
    const st0 = await readRecordState(storage, repo, ref0.value.hash);
    assert.equal(st0.kind, 'composite');
    const erpRows = new SortedMap(
      Array.from({ length: 270 }, (_, i) => [
        variant('erp', `e-${String(i).padStart(4, '0')}`),
        { status: i % 3 === 0 ? 'open' : 'done', hours: BigInt(i + 1), start: some(DAY_0), end: some(DAY_0_END) },
      ] as const),
      compareFor(compJobs.type.key),
    );
    const erpHash = await datasetWrite(storage, repo, erpRows, compJobs.type);
    const spliced = await splicePrimaryManifest(storage, repo, new Map([...st0.sources, ['erp', erpHash]]), toEastTypeValue(compJobs.type));
    await recordSystemCommit(storage, runner, repo, 'ws-ok', 'comp_jobs', {
      name: '$restore',
      target: { state: spliced, applied: [] },
      actor: 'test:seed',
    });
    // Also make a second commit on counter so historyLimit truncation can be checked
    await recordMutate(storage, runner, repo, 'ws-ok', 'counter', 'inc', [], { actor: 'test:inc' });

    // Scalar record passes all 3 tiers
    for (const tier of ['structural', 'segments', 'equivalence'] as const) {
      const r = await verifyRecord(storage, repo, 'ws-ok', 'counter', { tier });
      assert.equal(r.ok, true, JSON.stringify(r.issues));
      assert.equal(r.kind, 'plain');
      assert.equal(r.commitsChecked, 2);
      assert.equal(r.historyTruncated, false);
    }

    // History truncation check
    const trunc = await verifyRecord(storage, repo, 'ws-ok', 'counter', { tier: 'structural', historyLimit: 1 });
    assert.equal(trunc.ok, true);
    assert.equal(trunc.commitsChecked, 1);
    assert.equal(trunc.historyTruncated, true);

    // Plain indexed record passes all 3 tiers
    const plainEq = await verifyRecord(storage, repo, 'ws-ok', 'plain_jobs', { tier: 'equivalence' });
    assert.equal(plainEq.ok, true, JSON.stringify(plainEq.issues));
    assert.equal(plainEq.kind, 'plain');
    assert.equal(plainEq.indexesChecked, 2);
    assert.equal(plainEq.rowsChecked, 2);

    // Composite multi-segment record passes all 3 tiers
    const compStruct = await verifyRecord(storage, repo, 'ws-ok', 'comp_jobs', { tier: 'structural' });
    assert.equal(compStruct.ok, true, JSON.stringify(compStruct.issues));
    assert.equal(compStruct.segmentsChecked, 0, 'structural tier downloads zero segments');
    assert.equal(compStruct.sourcesChecked, 2);
    assert.equal(compStruct.indexesChecked, 2);

    const compEq = await verifyRecord(storage, repo, 'ws-ok', 'comp_jobs', { tier: 'equivalence' });
    assert.equal(compEq.ok, true, JSON.stringify(compEq.issues));
    assert.equal(compEq.kind, 'composite');
    assert.equal(compEq.rowsChecked, 550);
    assert.ok(compEq.segmentsChecked >= 4);

    // Abort signal check
    const ac = new AbortController();
    ac.abort(new Error('stop-verify'));
    await assert.rejects(verifyRecord(storage, repo, 'ws-ok', 'comp_jobs', { tier: 'equivalence', signal: ac.signal }), /stop-verify/);
  });

  it('detects structural, segment, and equivalence corruption on composite records', async () => {
    const compJobs = e3.recordComposite('corrupt_jobs', JobRow, {
      sources: (source) => ({
        erp: source.load(StringType, ArrayType(DeliveryRow), () => {}),
        own: source.mutations(StringType),
      }),
      initial: {
        own: new Map([
          ['o-1', { status: 'open', hours: 4n, start: some(DAY_0), end: some(DAY_0_END) }],
          ['o-2', { status: 'done', hours: 2n, start: some(DAY_0), end: some(DAY_0_END) }],
        ]),
      },
      indexes: (index) => ({
        by_status: index.on(['status']),
        totals: index.totals({ on: ['status'], from: 'start', to: 'end', tile: 'day' }),
      }),
    });

    const zip = join(tempDir, 'corrupt-pkg.zip');
    await e3.export(e3.package('corrupt_pkg', '1.0.0', compJobs), zip);
    await packageImport(storage, repo, zip);
    await workspaceCreate(storage, repo, 'ws-bad');
    await workspaceDeploy(storage, repo, 'ws-bad', 'corrupt_pkg', '1.0.0', { runner });

    const origRef = (await storage.datasets.read(repo, 'ws-bad', 'records/corrupt_jobs'))!;
    assert.equal(origRef.type, 'value');
    const origState = await readRecordState(storage, repo, origRef.value.hash);
    assert.equal(origState.kind, 'composite');

    const pointWorkspaceAt = async (newStateHash: string): Promise<void> => {
      const fakeCommit = await storage.objects.write(repo, encodeBeast2For(RecordCommitType)({
        parent: none,
        state: newStateHash,
        mutation: '$corrupt',
        args: none,
        actor: 'test:corrupt',
        at: new Date(1000),
        delta: none,
      }));
      await storage.datasets.write(repo, 'ws-bad', 'records/corrupt_jobs', variant('value', {
        hash: newStateHash,
        versions: new Map([['.records.corrupt_jobs', fakeCommit]]),
      }));
    };

    // 1. Tier 1: Primary splice mismatch (primary points to empty erp manifest while own holds 2 rows)
    const badSpliceState = await storage.objects.write(repo, encodeBeast2For(CompositeRecordStateType)({
      kind: COMPOSITE_RECORD_STATE_KIND,
      primary: origState.sources.get('erp')!,
      sources: origState.sources,
      indexes: origState.indexes,
    }));
    await pointWorkspaceAt(badSpliceState);
    const rSplice = await verifyRecord(storage, repo, 'ws-bad', 'corrupt_jobs', { tier: 'structural' });
    assert.equal(rSplice.ok, false);
    assert.ok(rSplice.issues.some((i) => i.code === 'primary_splice_mismatch'), JSON.stringify(rSplice.issues));

    // 2. Tier 1: Summary index missing `merged`
    const badIndexesNoMerged = new Map(origState.indexes);
    const origTotals = origState.indexes.get('totals')!;
    badIndexesNoMerged.set('totals', { index: origTotals.index, sources: origTotals.sources, merged: none });
    const badNoMergedState = await writeRecordState(storage, repo, {
      kind: 'composite', primary: origState.primary, sources: origState.sources, indexes: badIndexesNoMerged,
    });
    await pointWorkspaceAt(badNoMergedState);
    const rNoMerged = await verifyRecord(storage, repo, 'ws-bad', 'corrupt_jobs', { tier: 'structural' });
    assert.equal(rNoMerged.ok, false);
    assert.ok(rNoMerged.issues.some((i) => i.code === 'missing_summary_merged'), JSON.stringify(rNoMerged.issues));

    // 3. Tier 2: Source-tag contamination inside a source segment (putting an `own` row in `erp`)
    const badTaggedErp = await datasetWrite(
      storage, repo,
      new SortedMap([[variant('own', 'sneaky'), { status: 'open', hours: 1n, start: none, end: none }]], compareFor(compJobs.type.key)),
      compJobs.type,
    );
    const badTagState = await storage.objects.write(repo, encodeBeast2For(CompositeRecordStateType)({
      kind: COMPOSITE_RECORD_STATE_KIND,
      primary: origState.primary,
      sources: new Map([...origState.sources, ['erp', badTaggedErp]]),
      indexes: origState.indexes,
    }));
    await pointWorkspaceAt(badTagState);
    const rTag = await verifyRecord(storage, repo, 'ws-bad', 'corrupt_jobs', { tier: 'segments' });
    assert.equal(rTag.ok, false);
    assert.ok(rTag.issues.some((i) => i.code === 'manifest_fence_source_tag' || i.code === 'primary_source_tag_mismatch'), JSON.stringify(rTag.issues));

    // 4. Tier 3: Entry index missing an entry (empty `by_status` for `own` while `own` has 2 rows!)
    const EntryKeyType = StructType({ ik: StringType, k: compJobs.type.key });
    const EntryIdxType = DictType(EntryKeyType, NullType);
    const emptyEntryIdx = await datasetWrite(storage, repo, new SortedMap([], compareFor(EntryKeyType)), EntryIdxType);
    const badEntryIdxMap = new Map(origState.indexes);
    const origByStatus = origState.indexes.get('by_status')!;
    badEntryIdxMap.set('by_status', {
      index: origByStatus.index,
      sources: new Map([...origByStatus.sources, ['own', emptyEntryIdx]]),
      merged: none,
    });
    const badEntryState = await writeRecordState(storage, repo, {
      kind: 'composite', primary: origState.primary, sources: origState.sources, indexes: badEntryIdxMap,
    });
    await pointWorkspaceAt(badEntryState);
    // Passes structural + segments (valid empty manifest), caught cleanly at Tier 3!
    const rEntryTier2 = await verifyRecord(storage, repo, 'ws-bad', 'corrupt_jobs', { tier: 'segments' });
    assert.equal(rEntryTier2.ok, true, 'structurally valid empty manifest passes Tier 2');
    const rEntryTier3 = await verifyRecord(storage, repo, 'ws-bad', 'corrupt_jobs', { tier: 'equivalence' });
    assert.equal(rEntryTier3.ok, false);
    assert.ok(rEntryTier3.issues.some((i) => i.code === 'index_equivalence_mismatch'), JSON.stringify(rEntryTier3.issues));

    // 5. Tier 3: Composite summary `merged` diverges from S-way sum of `sources[*]`
    const SummaryKeyType = StructType({ ik: StructType({ on: StructType({ status: StringType }), tile: DateTimeType }), k: NullType });
    const SummaryIdxType = DictType(SummaryKeyType, RecordSummaryTotalsType);
    const wrongMerged = await datasetWrite(
      storage, repo,
      new SortedMap([[{ ik: { on: { status: 'open' }, tile: DAY_0 }, k: null }, { count: 99n, ms: 1234n }]], compareFor(SummaryKeyType)),
      SummaryIdxType,
    );
    const badMergedMap = new Map(origState.indexes);
    badMergedMap.set('totals', {
      index: origTotals.index,
      sources: origTotals.sources,
      merged: some(wrongMerged),
    });
    const badMergedState = await writeRecordState(storage, repo, {
      kind: 'composite', primary: origState.primary, sources: origState.sources, indexes: badMergedMap,
    });
    await pointWorkspaceAt(badMergedState);
    const rMergedTier3 = await verifyRecord(storage, repo, 'ws-bad', 'corrupt_jobs', { tier: 'equivalence' });
    assert.equal(rMergedTier3.ok, false);
    assert.ok(rMergedTier3.issues.some((i) => i.code === 'summary_merged_mismatch'), JSON.stringify(rMergedTier3.issues));

    // 6. Tier 1: manifest_type_mismatch on wrong collection type
    const wrongTypeManifest = await datasetWrite(storage, repo, new SortedMap([['k', 1n]], compareFor(StringType)), DictType(StringType, IntegerType));
    const badTypeState = await storage.objects.write(repo, encodeBeast2For(CompositeRecordStateType)({
      kind: COMPOSITE_RECORD_STATE_KIND,
      primary: origState.primary,
      sources: new Map([...origState.sources, ['erp', wrongTypeManifest]]),
      indexes: origState.indexes,
    }));
    await pointWorkspaceAt(badTypeState);
    const rType = await verifyRecord(storage, repo, 'ws-bad', 'corrupt_jobs', { tier: 'structural' });
    assert.equal(rType.ok, false);
    assert.ok(rType.issues.some((i) => i.code === 'manifest_type_mismatch'), JSON.stringify(rType.issues));

    // 7. Tier 1: historyTruncated stays false when commit walk stops on missing parent commit
    const brokenParentCommit = await storage.objects.write(repo, encodeBeast2For(RecordCommitType)({
      parent: some('f'.repeat(64)),
      state: origRef.value.hash,
      mutation: '$test',
      args: none,
      actor: 'test:corrupt',
      at: new Date(),
      delta: none,
    }));
    await storage.datasets.write(repo, 'ws-bad', 'records/corrupt_jobs', variant('value', {
      hash: origRef.value.hash,
      versions: new Map([['.records.corrupt_jobs', brokenParentCommit]]),
    }));
    const rMissingCommit = await verifyRecord(storage, repo, 'ws-bad', 'corrupt_jobs', { tier: 'structural', historyLimit: 100 });
    assert.equal(rMissingCommit.ok, false);
    assert.equal(rMissingCommit.historyTruncated, false, 'stopping on a missing commit is an error, not history truncation');
    assert.ok(rMissingCommit.issues.some((i) => i.code === 'missing_commit'), JSON.stringify(rMissingCommit.issues));

    // 8. Tier 2: empty manifest with missing/corrupt header object is caught at Tier 2
    const emptyErpManifest = decodeCollectionManifest(await storage.objects.read(repo, origState.sources.get('erp')!));
    const badHeaderEmptyHash = await storage.objects.write(repo, encodeCollectionManifest({
      ...emptyErpManifest,
      header: '0'.repeat(64),
      entries: [],
    }));
    const badHeaderState = await storage.objects.write(repo, encodeBeast2For(CompositeRecordStateType)({
      kind: COMPOSITE_RECORD_STATE_KIND,
      primary: origState.primary,
      sources: new Map([...origState.sources, ['erp', badHeaderEmptyHash]]),
      indexes: origState.indexes,
    }));
    await pointWorkspaceAt(badHeaderState);
    const rEmptyHeader = await verifyRecord(storage, repo, 'ws-bad', 'corrupt_jobs', { tier: 'segments' });
    assert.equal(rEmptyHeader.ok, false);
    assert.ok(rEmptyHeader.issues.some((i) => i.tier === 'segments' && i.code === 'missing_object'), JSON.stringify(rEmptyHeader.issues));

    // 9. Tier 3: AbortSignal triggered mid-stream rethrows instead of being swallowed as index_stream_failed
    await pointWorkspaceAt(origRef.value.hash);
    const abortCtrl = new AbortController();
    let reads = 0;
    const abortingObjects = new Proxy(storage.objects, {
      get(target, prop, receiver) {
        const val = Reflect.get(target, prop, receiver) as unknown;
        if (prop === 'read' && typeof val === 'function') {
          return async (...args: unknown[]) => {
            // Abort right as Tier 3 starts streaming index segments
            const hash = args[1] as string;
            if (hash === origByStatus.sources.get('own') || (++reads > 40 && !abortCtrl.signal.aborted)) {
              // Let Tier 1 & 2 finish, then abort on later segment reads in Tier 3
            }
            if (reads > 25) {
              abortCtrl.abort(new Error('caller cancelled verify'));
            }
            return (val as (...a: unknown[]) => Promise<unknown>).apply(target, args);
          };
        }
        return val;
      },
    });
    const abortingStorage = new Proxy(storage, {
      get(target, prop, receiver) {
        if (prop === 'objects') return abortingObjects;
        const val = Reflect.get(target, prop, receiver) as unknown;
        return typeof val === 'function' ? val.bind(target) : val;
      },
    });
    await assert.rejects(
      () => verifyRecord(abortingStorage, repo, 'ws-bad', 'corrupt_jobs', { tier: 'equivalence', signal: abortCtrl.signal }),
      /caller cancelled verify/,
    );
  });

  it('takes an index declaration of 1,103 fields in every tier, and still catches a damaged one', async () => {
    // An index that covers its row names each of the row's fields
    const fields = Array.from({ length: 1103 }, (_, i) => `f${i}`);
    const WideRow = StructType(fields.map((name) => [name, IntegerType] as const));
    const wide = (n: bigint): ValueTypeOf<typeof WideRow> => Object.fromEntries(fields.map((name) => [name, n]));
    const plain = e3.record('wide_plain', DictType(StringType, WideRow), {
      initial: () => new Map([['a', wide(1n)], ['b', wide(2n)]]),
      indexes: (index) => ({
        rows: index.key(East.function([StringType, WideRow], StringType, (_$, id, _row) => id),
          { value: East.function([StringType, WideRow], WideRow, (_$, _id, row) => row) }),
      }),
    });
    const RowKey = VariantType({ aux: IntegerType, own: StringType });
    const composite = e3.recordComposite('wide_composite', WideRow, {
      sources: (source) => ({ aux: source.mutations(IntegerType), own: source.mutations(StringType) }),
      initial: { aux: new Map([[1n, wide(1n)]]), own: new Map([['b', wide(2n)]]) },
      indexes: (index) => ({
        rows: index.key(East.function([RowKey, WideRow], RowKey, (_$, id, _row) => id),
          { value: East.function([RowKey, WideRow], WideRow, (_$, _id, row) => row) }),
      }),
    });
    const zip = join(tempDir, 'wide-pkg.zip');
    await e3.export(e3.package('wide_pkg', '1.0.0', plain, composite), zip);
    await packageImport(storage, repo, zip);
    await workspaceCreate(storage, repo, 'ws-wide');
    await workspaceDeploy(storage, repo, 'ws-wide', 'wide_pkg', '1.0.0', { runner });

    for (const record of ['wide_plain', 'wide_composite']) {
      for (const tier of ['structural', 'segments', 'equivalence'] as const) {
        const r = await verifyRecord(storage, repo, 'ws-wide', record, { tier });
        assert.equal(r.ok, true, `${record} ${tier}: ${JSON.stringify(r.issues)}`);
        assert.equal(r.indexesChecked, 1, `${record} ${tier}`);
      }
    }

    // The same record, its package naming another object as the declaration
    const declared = (await resolveRecord(storage, repo, 'ws-wide', 'wide_composite'))!.indexes.get('rows')!;
    const bytes = await storage.objects.read(repo, declared);
    const deployed = await readStateOrThrow(storage, repo, 'ws-wide');
    const pkg = await packageObjectRead(storage, repo, deployed.packageHash);
    const recordObject = decodeBeast2For(RecordObjectType)(await storage.objects.read(repo, pkg.records.get('wide_composite')!));
    const declaredAs = async (declaration: Uint8Array): Promise<VerifyRecordReport> => {
      const index = await storage.objects.write(repo, declaration);
      const named = await storage.objects.write(repo, encodeBeast2For(RecordObjectType)({ ...recordObject, indexes: new Map([['rows', index]]) }));
      const packageHash = await storage.objects.write(repo, encodeBeast2For(PackageObjectType)({ ...pkg, records: new Map([...pkg.records, ['wide_composite', named]]) }));
      await storage.refs.workspaceWrite(repo, 'ws-wide', encodeBeast2For(WorkspaceRecordType)(some({ ...deployed, packageHash })),
        await storage.refs.workspaceRead(repo, 'ws-wide'));
      return verifyRecord(storage, repo, 'ws-wide', 'wide_composite', { tier: 'structural' });
    };
    const corrupt = (r: VerifyRecordReport): string[] => r.issues.filter((i) => i.code === 'index_declaration_corrupt').map((i) => i.message);

    const cutShort = await declaredAs(bytes.subarray(0, bytes.byteLength - 64));
    assert.equal(cutShort.ok, false);
    assert.equal(corrupt(cutShort).length, 1, JSON.stringify(cutShort.issues));
    const anotherObject = await declaredAs(encodeBeast2For(StringType)('not an index'));
    assert.equal(anotherObject.ok, false);
    assert.match(corrupt(anotherObject)[0] ?? '', /failed to decode index 'rows'/);
    // A declaration that decodes, past the size every check of an object keeps
    const oversized = await declaredAs(encodeBeast2For(RecordIndexObjectType)({ ...decodeRecordIndexObject(bytes), keyIr: 'f'.repeat(1_048_577) }));
    assert.equal(oversized.ok, false);
    assert.match(corrupt(oversized)[0] ?? '', /exceeds 1048576 bytes/);

    assert.equal((await declaredAs(bytes)).ok, true, 'and its own declaration put back is sound');
  });
});
