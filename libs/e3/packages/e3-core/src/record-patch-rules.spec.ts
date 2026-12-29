/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * What a record keeps to however a mutation's delta is applied (#1990's C4 to
 * C8):
 *
 * - which refusal each kind of delta meets, in its own words, and which of them
 *   a caller may retry;
 * - a composite record of sixteen sources, an external one among them: each op
 *   reaches its own source, the seams between two sources' segments, and a
 *   summary's `merged` moved only by a net that is not nothing;
 * - a delta applied to a later state than the one it was made over: the state
 *   two writes in order leave, or a conflict;
 * - a keyed retry of a commit that landed while its caller saw it fail;
 * - everything done to the record afterwards: a rollback, a restore, a
 *   compaction, a reindex, a migrating deploy, a copy and a backup, each
 *   leaving a record `verifyRecord` finds nothing wrong with.
 *
 * Both shapes of record go through each, where the rule is not a composite
 * record's own.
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
  PatchType,
  SortedMap,
  StringType,
  StructType,
  VariantType,
  compareFor,
  decodeBeast2For,
  diffFor,
  encodeBeast2For,
  printFor,
  some,
  toEastTypeValue,
  variant,
  type ValueTypeOf,
} from '@elaraai/east';
import { MAX_COMPOSITE_SOURCES, decodeRecordIndexObject, mutationDeltaType } from '@elaraai/e3-types';
import e3 from '@elaraai/e3';
import { LocalStorage } from './storage/local/index.js';
import { LocalTaskRunner } from './execution/LocalTaskRunner.js';
import { packageImport } from './package-files.js';
import { workspaceCopy, workspaceCreate } from './workspaces.js';
import { workspaceDeploy, workspaceExport } from './workspace-files.js';
import { readRecordState, writeRecordState, type RecordStateRefs } from './record-state.js';
import {
  recordCompact,
  recordHistory,
  recordMutate,
  recordReindex,
  recordSystemCommit,
  type MutationOutcome,
  type RecordMutateOptions,
} from './records.js';
import {
  DeltaConflictError,
  ExternalSourceWriteError,
  checkLeadingRefusals,
  summarizeDelta,
  type DeltaEntry,
} from './record-apply.js';
import { buildSummaryMergeTask, splicePrimaryManifest } from './record-composite.js';
import { inputsHash } from './executions.js';
import { uuidv7 } from './uuid.js';
import { verifyRecord } from './record-verify.js';
import { launchedDelta } from './verify/delta-model.js';
import { readDatasetWhole, readManifest } from './dataset-open.js';
import { datasetWrite } from './trees.js';
import type { StorageBackend } from './storage/interfaces.js';
import { createTempDir, createTestRepo, removeTempDir, removeTestRepo } from './test-helpers.js';

const RowType = StructType({
  status: StringType,
  hours: IntegerType,
  start: OptionType(DateTimeType),
  end: OptionType(DateTimeType),
});
type Row = ValueTypeOf<typeof RowType>;

/** A row of one day's tile, eight hours long. */
function row(status: string, hours: bigint, day = 1): Row {
  const at = (hour: number): Date => new Date(Date.UTC(2026, 5, day, hour));
  return { status, hours, start: some(at(0)), end: some(at(8)) };
}

/** The composite record's solution sources, in its canonical order but for the
 *  external `erp`, which sorts between `e` and `f`. */
const SOLUTION = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm', 'n', 'o'] as const;
type Source = typeof SOLUTION[number];

const jobsKey = VariantType({
  a: StringType, b: StringType, c: StringType, d: StringType, e: StringType, erp: StringType, f: StringType, g: StringType,
  h: StringType, i: StringType, j: StringType, k: StringType, l: StringType, m: StringType, n: StringType, o: StringType,
});
type JobsKey = ValueTypeOf<typeof jobsKey>;
const JobsType = DictType(jobsKey, RowType);

/** The composite record, its migration declared or not. `add_hours` adds to a
 *  row of `a`'s, by its id. */
const jobsRecord = (migrated: boolean) => e3.recordComposite('jobs', RowType, {
  sources: (source) => ({
    a: source.mutations(StringType), b: source.mutations(StringType), c: source.mutations(StringType),
    d: source.mutations(StringType), e: source.mutations(StringType),
    erp: source.load(StringType, ArrayType(RowType), () => {}),
    f: source.mutations(StringType), g: source.mutations(StringType), h: source.mutations(StringType),
    i: source.mutations(StringType), j: source.mutations(StringType), k: source.mutations(StringType),
    l: source.mutations(StringType), m: source.mutations(StringType), n: source.mutations(StringType),
    o: source.mutations(StringType),
  }),
  initial: { a: new Map() },
  indexes: (index) => ({
    by_status: index.on(['status']),
    totals: index.totals({ on: ['status'], from: 'start', to: 'end', tile: 'day' }),
  }),
  mutations: (mutation, { state, edit }) => ({
    patch: mutation.patch(),
    add_hours: mutation.edit(East.function([state, StringType, IntegerType, edit], NullType, ($, held, id, hours, emit) => {
      const was = $.let(held.get(variant('a', id)));
      $(emit.set(variant('a', id), { ...was, hours: was.hours.add(hours) }));
    })),
  }),
  ...(migrated && {
    migrations: (migration) => [
      migration.rows('double', East.function([jobsKey, RowType], RowType, (_$, _key, was) => ({ ...was, hours: was.hours.multiply(2n) }))),
    ],
  }),
});

const RunsType = DictType(StringType, RowType);

/** The plain record, its migration declared or not. */
const runsRecord = (migrated: boolean) => e3.record('runs', RunsType, {
  initial: new SortedMap<string, Row>([], compareFor(StringType)),
  indexes: (index) => ({
    by_status: index.on(['status']),
    totals: index.totals({ on: ['status'], from: 'start', to: 'end', tile: 'day' }),
  }),
  mutations: (mutation) => ({
    patch: mutation.patch(),
    add_hours: mutation.edit(East.function([RunsType, StringType, IntegerType, e3.mutation.editType(RunsType)], NullType, ($, held, key, hours, emit) => {
      const was = $.let(held.get(key));
      $(emit.set(key, { ...was, hours: was.hours.add(hours) }));
    })),
  }),
  ...(migrated && {
    migrations: (migration) => [
      migration.rows('double', East.function([StringType, RowType], RowType, (_$, _key, was) => ({ ...was, hours: was.hours.multiply(2n) }))),
    ],
  }),
});

/** One row changed: inserted with no `was`, deleted with no `is`, updated with
 *  both. */
interface Edit {
  readonly source: Source | 'erp';
  readonly id: string;
  readonly was?: Row;
  readonly is?: Row;
}

const patchOfRow = diffFor(RowType);

/** An edit as the Dict's patch carries it. */
function opOf({ was, is }: Edit) {
  if (was === undefined) return variant('insert', is!);
  if (is === undefined) return variant('delete', was);
  return variant('update', patchOfRow(was, is));
}

/** A record the rules are held on: how an edit is addressed in it. */
interface Shape {
  readonly what: string;
  readonly record: 'jobs' | 'runs';
  /** The one argument of its `patch` for these edits. */
  patch(edits: readonly Edit[]): Uint8Array;
  /** The row of `a`'s with this id, as `add_hours` names it. */
  hoursKey(id: string): Uint8Array;
  /** The key as a refusal prints it. */
  printed(edit: Pick<Edit, 'source' | 'id'>): string;
}

const jobKey = ({ source, id }: Pick<Edit, 'source' | 'id'>): JobsKey => variant(source, id);
const runKey = ({ source, id }: Pick<Edit, 'source' | 'id'>): string => `${source}/${id}`;

const composite: Shape = {
  what: 'a composite record',
  record: 'jobs',
  patch: (edits) => encodeBeast2For(PatchType(JobsType))(variant('patch',
    new SortedMap(edits.map((edit) => [jobKey(edit), opOf(edit)] as const), compareFor(jobsKey)))),
  hoursKey: (id) => encodeBeast2For(StringType)(id),
  printed: (edit) => printFor(jobsKey)(jobKey(edit)),
};
const plain: Shape = {
  what: 'a plain record',
  record: 'runs',
  patch: (edits) => encodeBeast2For(PatchType(RunsType))(variant('patch',
    new SortedMap(edits.map((edit) => [runKey(edit), opOf(edit)] as const), compareFor(StringType)))),
  hoursKey: (id) => encodeBeast2For(StringType)(runKey({ source: 'a', id })),
  printed: (edit) => printFor(StringType)(runKey(edit)),
};
const SHAPES = [composite, plain];

describe('a record\'s rules, whatever applies its delta', () => {
  let repo: string;
  let dir: string;
  let storage: LocalStorage;
  let runner: LocalTaskRunner;
  /** How many launches the runner has been asked for, by any of its `execute`s. */
  let ran = 0;

  before(async () => {
    repo = createTestRepo();
    dir = createTempDir();
    storage = new LocalStorage(dirname(repo));
    const local = new LocalTaskRunner(repo);
    runner = new Proxy(local, {
      get(target, name) {
        const value: unknown = Reflect.get(target, name, target);
        if (typeof value !== 'function') return value;
        return (...args: unknown[]): unknown => {
          if (String(name).startsWith('execute')) ran++;
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    });
    for (const [version, migrated] of [['1.0.0', false], ['2.0.0', true]] as const) {
      const zip = join(dir, `rules-${version}.zip`);
      await e3.export(e3.package('rules', version, jobsRecord(migrated), runsRecord(migrated)), zip);
      await packageImport(storage, repo, zip);
    }
  });

  after(() => {
    removeTestRepo(repo);
    removeTempDir(dir);
  });

  /** A workspace of its own, holding both records with no row. */
  async function workspace(name: string): Promise<string> {
    await workspaceCreate(storage, repo, name);
    await workspaceDeploy(storage, repo, name, 'rules', '1.0.0', { runner });
    return name;
  }

  /** A record's ref: its state's hash and its head commit's. */
  async function head(ws: string, record: string): Promise<{ state: string; commit: string }> {
    const ref = await storage.datasets.read(repo, ws, `records/${record}`);
    if (ref?.type !== 'value') assert.fail(`${record} holds a state`);
    return { state: ref.value.hash, commit: ref.value.versions.get(`.records.${record}`)! };
  }

  const stateOf = async (ws: string, record: string): Promise<RecordStateRefs> => readRecordState(storage, repo, (await head(ws, record)).state);

  async function compositeState(ws: string): Promise<RecordStateRefs> {
    const state = await stateOf(ws, 'jobs');
    if (state.kind !== 'composite') assert.fail('a composite record\'s state');
    return state;
  }

  const options = (extra: Partial<RecordMutateOptions> = {}): RecordMutateOptions => ({ actor: 'test:rules', ...extra });

  const save = (ws: string, shape: Shape, edits: readonly Edit[], extra: Partial<RecordMutateOptions> = {}, on: StorageBackend = storage): Promise<MutationOutcome> =>
    recordMutate(on, runner, repo, ws, shape.record, 'patch', [shape.patch(edits)], options(extra));

  /** An outcome that must be a commit. */
  function committed(outcome: MutationOutcome): { commitHash: string; stateHash: string } {
    if (outcome.kind !== 'committed') assert.fail(`not committed, ${outcome.kind}: ${'message' in outcome ? outcome.message : 'stderr' in outcome ? outcome.stderr : 'detail' in outcome ? outcome.detail : ''}`);
    return outcome;
  }

  /** Holds a record to the three tiers of `verifyRecord`. */
  async function verified(ws: string, record: string, when: string): Promise<void> {
    for (const tier of ['structural', 'segments', 'equivalence'] as const) {
      const report = await verifyRecord(storage, repo, ws, record, { tier });
      assert.deepEqual(report.issues, [], `${when}, ${tier}`);
    }
  }

  /** The hours a record holds, by the key as it prints, in its order. */
  async function hoursOf(ws: string, shape: Shape): Promise<[string, bigint][]> {
    const { primary } = await stateOf(ws, shape.record);
    const bytes = await readDatasetWhole(storage, repo, primary);
    return shape.record === 'jobs'
      ? [...decodeBeast2For(JobsType)(bytes)].map(([key, held]) => [printFor(jobsKey)(key), held.hours])
      : [...decodeBeast2For(RunsType)(bytes)].map(([key, held]) => [printFor(StringType)(key), held.hours]);
  }

  /** Gives the external source rows, which no mutation may write: as a load
   *  leaves them, committed by a `$restore`. */
  async function loaded(ws: string, rows: readonly (readonly [string, Row])[]): Promise<void> {
    const state = await compositeState(ws);
    const erp = await datasetWrite(storage, repo, new SortedMap(rows.map(([id, held]) => [variant('erp', id), held] as const), compareFor(jobsKey)), JobsType);
    const primary = await splicePrimaryManifest(storage, repo, new Map([...state.sources, ['erp', erp]]), toEastTypeValue(JobsType));
    committed(await recordSystemCommit(storage, runner, repo, ws, 'jobs', { name: '$restore', target: { state: primary, applied: [] }, actor: 'test:load' }));
  }

  describe('the classes of refusal (C4)', () => {
    it('refuses a write to an external source as invalid, ahead of a stale one, running its program once and writing nothing', async () => {
      const ws = await workspace('external');
      committed(await save(ws, composite, [{ source: 'a', id: '1', is: row('open', 1n) }]));
      const stood = await head(ws, 'jobs');

      const before = ran;
      // `a`'s delete is of a row it does not hold, and sorts first
      const outcome = await save(ws, composite, [
        { source: 'a', id: '0', was: row('open', 9n) },
        { source: 'erp', id: '1', is: row('open', 1n) },
      ]);
      assert.deepEqual(outcome, { kind: 'invalid', message: 'cannot mutate external source \'erp\'' });
      assert.equal(ran - before, 1, 'it is not tried again');
      assert.deepEqual(await head(ws, 'jobs'), stood);
    });

    it('takes a delta\'s `$external` over its `$conflict`, whichever order they come in, as a launch does', async () => {
      // As a load reads why its program refused, before it applies anything
      const check = (...entries: DeltaEntry[]): Promise<void> => checkLeadingRefusals((async function* () { yield* entries; })());
      const external: DeltaEntry = { target: '$external', key: 'a source a load writes', op: null };
      const conflict: DeltaEntry = { target: '$conflict', key: 'a stale write', op: null };
      const refused = (type: typeof ExternalSourceWriteError | typeof DeltaConflictError, message: string) => (err: unknown): boolean =>
        err instanceof type && err.message === message;
      await assert.rejects(check(conflict, external), refused(ExternalSourceWriteError, 'a source a load writes'));
      await assert.rejects(check(external, conflict), refused(ExternalSourceWriteError, 'a source a load writes'));
      await assert.rejects(check(conflict), refused(DeltaConflictError, 'a stale write'));

      // A stored delta's come in one order: a launch says the same of it
      const { sources } = await compositeState(await workspace('markers'));
      const type = mutationDeltaType([{ name: 'primary', keyType: jobsKey, collectionType: JobsType }], { externalRefusal: true });
      for (const [markers, refusal, message] of [
        [[conflict, external], 'external', 'a source a load writes'], [[conflict], 'conflict', 'a stale write'],
      ] as const) {
        const delta = await datasetWrite(storage, repo, new SortedMap<unknown, unknown>(
          markers.map(({ target, key, op }) => [variant(target, key), variant(target, op)] as const), compareFor(toEastTypeValue(type.key)) as (a: unknown, b: unknown) => -1 | 0 | 1), type);
        assert.deepEqual(await launchedDelta(storage, repo, { kind: 'composite', state: { sources, indexes: new Map() }, allowed: new Set(SOLUTION) }, delta), { kind: 'refused', refusal, message });
      }
    });

    for (const shape of SHAPES) {
      it(`${shape.what}: says a stale write is a conflict, naming its key, and writes nothing`, async () => {
        const ws = await workspace(`stale-${shape.record}`);
        committed(await save(ws, shape, [{ source: 'a', id: '1', is: row('open', 1n) }]));
        const stood = await head(ws, shape.record);
        for (const [what, edit] of [
          ['an insert of a row held', { source: 'a', id: '1', is: row('open', 5n) }],
          ['a delete of a row not held', { source: 'a', id: '2', was: row('open', 1n) }],
          ['a delete of a row since changed', { source: 'a', id: '1', was: row('open', 7n) }],
          ['an update of a row since changed', { source: 'a', id: '1', was: row('open', 7n), is: row('open', 8n) }],
        ] as [string, Edit][]) {
          const outcome = await save(ws, shape, [edit]);
          if (outcome.kind !== 'conflict') assert.fail(`${what}: ${outcome.kind}`);
          assert.equal(outcome.attempts, 1, `${what}: the caller retries it, over a state it reads again`);
          assert.ok(outcome.detail!.includes(shape.printed(edit)), `${what} names its key: ${outcome.detail}`);
        }
        assert.deepEqual(await head(ws, shape.record), stood);
      });

      for (const [index, what, why] of [
        ['totals', 'its summary disagrees with, saying which total', () =>
          'the total under (ik=(on=(status="open"), tile=2026-06-01T00:00:00.000), k=null) would be -1 rows covering -28800000 ms — ' +
          'fewer than no rows: the summary disagrees with its record; rebuild it (e3 reindex)'],
        ['by_status', 'its index disagrees with, saying which entry', (key) =>
          `Cannot delete key (ik="open", k=${key}) - key does not exist: the index disagrees with its record; rebuild it (e3 reindex)`],
      ] as [index: string, what: string, why: (key: string) => string][]) {
        it(`${shape.what}: fails a write ${what}, until it is rebuilt`, async () => {
          const ws = await workspace(`integrity-${index}-${shape.record}`);
          const empty = await stateOf(ws, shape.record);
          // A row of the case's own: a delete another case made is served from the cache
          const held: Edit = { source: 'a', id: index, is: row('open', 1n) };
          committed(await save(ws, shape, [held]));

          // The record with the row, over the index it had without it
          const full = await stateOf(ws, shape.record);
          const torn = await writeRecordState(storage, repo, { ...full, indexes: new Map([...full.indexes, [index, empty.indexes.get(index)!]]) } as RecordStateRefs);
          committed(await recordSystemCommit(storage, runner, repo, ws, shape.record, { name: '$restore', target: { state: torn, applied: [] }, actor: 'test:tear' }));
          const stood = await head(ws, shape.record);

          const before = ran;
          const gone: Edit = { source: 'a', id: index, was: held.is! };
          assert.deepEqual(await save(ws, shape, [gone]), { kind: 'failed', exitCode: -1, stderr: `${index}: ${why(shape.printed(held))}` });
          assert.equal(ran - before, 1, 'it is not tried again');
          assert.deepEqual(await head(ws, shape.record), stood);

          committed(await recordReindex(storage, runner, repo, ws, shape.record, { actor: 'test:rules' }));
          committed(await save(ws, shape, [gone]));
          await verified(ws, shape.record, 'rebuilt, and written to');
        });
      }
    }
  });

  describe('a composite record of sixteen sources (C5)', () => {
    /** The rows a source holds, as the store would write them alone. */
    const written = (source: Source, rows: readonly (readonly [string, Row])[]): Promise<string> =>
      datasetWrite(storage, repo, new SortedMap(rows.map(([id, held]) => [variant(source, id), held] as [JobsKey, Row]), compareFor(jobsKey)), JobsType);

    /** The totals `merged` holds, in their keys' order. */
    async function merged(state: RecordStateRefs): Promise<{ count: bigint; ms: bigint }[]> {
      const totals = state.indexes.get('totals')!.merged;
      if (totals.type !== 'some') assert.fail('a summary is merged');
      const manifest = (await readManifest(storage, repo, totals.value))!;
      const held = decodeBeast2For(manifest.type)(await readDatasetWhole(storage, repo, totals.value)) as Map<unknown, { count: bigint; ms: bigint }>;
      return [...held.values()];
    }

    it('writes one mutation to every source it names, each under one index key, and leaves the external one', async () => {
      assert.equal(SOLUTION.length + 1, MAX_COMPOSITE_SOURCES);
      const ws = await workspace('sixteen');
      await loaded(ws, [['1', row('open', 100n)]]);
      const before = await compositeState(ws);

      // One id, one status and one day in all fifteen
      const held = (i: number): Row => row('open', BigInt(i + 1));
      committed(await save(ws, composite, SOLUTION.map((source, i) => ({ source, id: '1', is: held(i) }))));
      const state = await compositeState(ws);
      for (const [i, source] of SOLUTION.entries()) {
        assert.equal(state.sources.get(source), await written(source, [['1', held(i)]]), `${source} holds its own row, and no other's`);
        const entries = (await readManifest(storage, repo, state.indexes.get('by_status')!.sources.get(source)!))!.entries;
        assert.deepEqual(entries.map(({ count }) => count), [1n], `${source}'s entry is under its own arm`);
      }
      assert.equal(state.sources.get('erp'), before.sources.get('erp'));
      for (const index of ['by_status', 'totals']) {
        assert.equal(state.indexes.get(index)!.sources.get('erp'), before.indexes.get(index)!.sources.get('erp'), `${index}, erp's`);
      }
      assert.deepEqual(await merged(state), [{ count: 16n, ms: 16n * 28_800_000n }], 'one total of all sixteen');
      await verified(ws, 'jobs', 'a row in every source');

      // One source's row goes from under the key the others hold
      committed(await save(ws, composite, [{ source: 'h', id: '1', was: held(SOLUTION.indexOf('h')) }]));
      const without = await compositeState(ws);
      for (const source of [...SOLUTION, 'erp']) {
        assert.equal(without.sources.get(source) === state.sources.get(source), source !== 'h', `${source} ${source === 'h' ? 'moves' : 'stands'}`);
      }
      assert.deepEqual(await merged(without), [{ count: 15n, ms: 15n * 28_800_000n }]);
      await verified(ws, 'jobs', 'one of them gone');
    });

    it('keeps the seams between sources: at the first and the last key of each side, and with a source emptied', async () => {
      const ws = await workspace('seams');
      const id = (i: number): string => String(i).padStart(5, '0');
      // Several segments each side of the external source's
      const rows = new Map<Source, Map<string, Row>>((['e', 'f'] as const).map((source) =>
        [source, new Map(Array.from({ length: 3_000 }, (_, i) => [id(i + 1), row(`s${i % 7}`, BigInt(i), 1 + i % 5)]))]));
      await loaded(ws, Array.from({ length: 2_000 }, (_, i) => [id(i + 1), row('erp', BigInt(i))] as const));
      const erp = (await compositeState(ws)).sources.get('erp')!;

      /** Saves edits, and holds the record to the rows they leave. */
      const step = async (what: string, edits: readonly Edit[]): Promise<void> => {
        committed(await save(ws, composite, edits));
        for (const { source, id: at, is } of edits) {
          const of = rows.get(source as Source)!;
          if (is === undefined) of.delete(at);
          else of.set(at, is);
        }
        const state = await compositeState(ws);
        for (const [source, held] of rows) {
          const sorted = [...held].sort(([a], [b]) => compareFor(StringType)(a, b));
          assert.equal(state.sources.get(source), await written(source, sorted), `${what}: ${source} is as the store writes its rows`);
        }
        assert.equal(state.sources.get('erp'), erp, `${what}: the external source stands`);
        assert.equal(state.primary, await splicePrimaryManifest(storage, repo, state.sources, toEastTypeValue(JobsType)), `${what}: the primary is the sources', in order`);
        await verified(ws, 'jobs', what);
      };

      await step('filled', [...rows].flatMap(([source, held]) => [...held].map(([at, is]) => ({ source, id: at, is }))));
      assert.ok((await readManifest(storage, repo, (await compositeState(ws)).sources.get('e')!))!.entries.length > 1, 'a source of several segments');
      const first = (source: Source): Edit => ({ source, id: id(1), was: rows.get(source)!.get(id(1))! });
      const last = (source: Source): Edit => ({ source, id: id(3_000), was: rows.get(source)!.get(id(3_000))! });
      await step('the rows at each seam deleted', [first('e'), last('e'), first('f'), last('f')]);
      await step('rows put past each seam', (['e', 'f'] as const).flatMap((source) =>
        [{ source, id: id(0), is: row('new', 1n) }, { source, id: id(9_999), is: row('new', 2n) }]));
      await step('a source emptied', [...rows.get('e')!].map(([at, was]) => ({ source: 'e' as const, id: at, was })));
      await step('and given a row again', [{ source: 'e', id: id(5), is: row('new', 3n) }]);
    });

    it('moves `merged` only where the net of every source\'s changes is not nothing', async () => {
      const ws = await workspace('net');
      const moved = row('open', 3n);
      committed(await save(ws, composite, [{ source: 'a', id: '1', is: moved }, { source: 'b', id: '2', is: row('open', 1n) }]));
      const before = await compositeState(ws);

      // The row goes from one source to another: each source's totals move, and their sum does not
      committed(await save(ws, composite, [{ source: 'a', id: '1', was: moved }, { source: 'c', id: '1', is: moved }]));
      const after = await compositeState(ws);
      const was = before.indexes.get('totals')!;
      const is = after.indexes.get('totals')!;
      assert.notEqual(is.sources.get('a'), was.sources.get('a'));
      assert.notEqual(is.sources.get('c'), was.sources.get('c'));
      assert.deepEqual(is.merged, was.merged, 'the sum stands');

      // As many rows, and less time: no row fewer is still a change
      const shorter: Row = { ...moved, end: some(new Date(Date.UTC(2026, 5, 1, 2))) };
      committed(await save(ws, composite, [{ source: 'c', id: '1', was: moved, is: shorter }]));
      assert.deepEqual(await merged(await compositeState(ws)), [{ count: 2n, ms: 10n * 3_600_000n }]);

      // And the last two rows of the tile: the total goes with them
      committed(await save(ws, composite, [{ source: 'b', id: '2', was: row('open', 1n) }, { source: 'c', id: '1', was: shorter }]));
      assert.deepEqual(await merged(await compositeState(ws)), []);
      await verified(ws, 'jobs', 'every row gone');
    });
  });

  /** A store over which another write lands just before the first swap of a
   *  record's ref, which that swap then loses. */
  function losing(winner: () => Promise<unknown>): StorageBackend {
    let lost = false;
    return overSwap(async (swap) => {
      if (!lost) {
        lost = true;
        await winner();
      }
      await swap();
    });
  }

  /** The store, each conditional write of a ref made through `through`, and
   *  `beforeRead` called before each read of one that asks for no revision. */
  function overSwap(through: (swap: () => Promise<unknown>) => Promise<void>, beforeRead: () => void = () => {}): StorageBackend {
    const bound = (target: object, name: string | symbol): unknown => {
      const value: unknown = Reflect.get(target, name, target);
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    };
    const datasets = new Proxy(storage.datasets, {
      get: (target, name) => {
        if (name === 'read') {
          return async (...args: Parameters<typeof target.read>) => {
            beforeRead();
            return target.read(...args);
          };
        }
        if (name !== 'writeIf') return bound(target, name);
        return async (...args: Parameters<typeof target.writeIf>) => {
          let wrote: unknown;
          await through(async () => { wrote = await target.writeIf(...args); });
          return wrote;
        };
      },
    });
    return new Proxy(storage, { get: (target, name) => name === 'datasets' ? datasets : bound(target, name) }) as StorageBackend;
  }

  describe('a delta applied to a later state (C6)', () => {
    const seed: Edit[] = [
      { source: 'a', id: '1', is: row('open', 1n) }, { source: 'a', id: '2', is: row('open', 2n) },
      { source: 'b', id: '1', is: row('done', 3n, 2) },
    ];

    for (const shape of SHAPES) {
      for (const [i, [what, winner, loser]] of ([
        // A composite record's patch is carried over without its program here
        ['of another source', [{ source: 'b', id: '1', was: row('done', 3n, 2), is: row('open', 4n) }], [{ source: 'a', id: '1', was: row('open', 1n), is: row('done', 5n, 3) }]],
        ['of the same source', [{ source: 'a', id: '2', was: row('open', 2n) }], [{ source: 'a', id: '1', was: row('open', 1n), is: row('done', 5n, 3) }, { source: 'a', id: '3', is: row('open', 6n) }]],
      ] as [string, Edit[], Edit[]][]).entries()) {
        it(`${shape.what}: a write that lost to one ${what} leaves what the two in order leave`, async () => {
          const ws = await workspace(`race-${shape.record}-${i}`);
          const control = await workspace(`order-${shape.record}-${i}`);
          for (const at of [ws, control]) committed(await save(at, shape, seed));

          let won: string | undefined;
          committed(await save(ws, shape, loser, {}, losing(async () => { won = committed(await save(ws, shape, winner)).commitHash; })));
          for (const edits of [winner, loser]) committed(await save(control, shape, edits));
          assert.equal((await head(ws, shape.record)).state, (await head(control, shape.record)).state);
          const [last, first] = await recordHistory(storage, repo, ws, shape.record);
          assert.equal(first!.hash, won, 'over the write that won');
          assert.equal(last!.commit.mutation, 'patch');
          await verified(ws, shape.record, 'both written');
        });
      }

      it(`${shape.what}: a write that lost to one of the same row is a conflict naming it, and the write that won stands`, async () => {
        const ws = await workspace(`clash-${shape.record}`);
        committed(await save(ws, shape, seed));
        const edit = (hours: bigint): Edit => ({ source: 'a', id: '1', was: row('open', 1n), is: row('open', hours) });
        let won: string | undefined;
        const outcome = await save(ws, shape, [edit(8n)], {}, losing(async () => { won = committed(await save(ws, shape, [edit(7n)])).commitHash; }));
        if (outcome.kind !== 'conflict') assert.fail(`a conflict, not ${outcome.kind}`);
        assert.equal(outcome.attempts, 2);
        assert.ok(outcome.detail!.includes(shape.printed(edit(8n))), outcome.detail);
        assert.equal((await head(ws, shape.record)).commit, won);
        assert.deepEqual((await hoursOf(ws, shape)).find(([key]) => key === shape.printed(edit(8n))), [shape.printed(edit(8n)), 7n]);
      });
    }
  });

  describe('a commit that landed while its caller saw it fail (C7)', () => {
    for (const shape of SHAPES) {
      it(`${shape.what}: a keyed retry is answered by it, and applies nothing twice, other writes since or not`, async () => {
        const ws = await workspace(`retry-${shape.record}`);
        const at: Edit = { source: 'a', id: '1', is: row('open', 1n) };
        committed(await save(ws, shape, [at]));
        // No patch, which would refuse a second time: hours added to whatever the row holds
        const add = (on: StorageBackend): Promise<MutationOutcome> =>
          recordMutate(on, runner, repo, ws, shape.record, 'add_hours', [shape.hoursKey(at.id), encodeBeast2For(IntegerType)(5n)], options({ idempotencyKey: 'add-5' }));

        // The store goes away as the write lands, so it is not found by its key either
        let away = false;
        const answers = (): void => {
          if (away) throw new Error('the store timed out');
        };
        await assert.rejects(add(overSwap(async (swap) => {
          await swap();
          away = true;
          answers();
        }, answers)), /the store timed out/);
        const landed = await head(ws, shape.record);

        const before = ran;
        assert.deepEqual(await add(storage), { kind: 'committed', commitHash: landed.commit, stateHash: landed.state });
        committed(await save(ws, shape, [{ source: 'b', id: '1', is: row('open', 2n) }]));
        const since = await head(ws, shape.record);
        assert.equal(ran - before, 1, 'the retry ran no program, and the write after it one');
        assert.deepEqual(await add(storage), { kind: 'committed', commitHash: landed.commit, stateHash: since.state });
        assert.deepEqual((await hoursOf(ws, shape))[0], [shape.printed(at), 6n]);
        assert.equal((await recordHistory(storage, repo, ws, shape.record)).filter(({ commit }) => commit.mutation === 'add_hours').length, 1);
      });
    }
  });

  describe('everything after it (C8)', () => {
    for (const shape of SHAPES) {
      it(`${shape.what}: verifies, and takes another write, after a rollback, a restore, a reindex, a compaction, a migrating deploy, a copy and a backup`, async () => {
        const ws = await workspace(`after-${shape.record}`);
        const { record } = shape;
        const first = committed(await save(ws, shape, [
          { source: 'a', id: '1', is: row('open', 1n) }, { source: 'a', id: '2', is: row('open', 2n) }, { source: 'b', id: '1', is: row('done', 3n, 2) },
        ]));
        const atFirst = await hoursOf(ws, shape);
        const second = committed(await save(ws, shape, [
          { source: 'a', id: '1', was: row('open', 1n), is: row('done', 4n, 3) }, { source: 'a', id: '2', was: row('open', 2n) }, { source: 'c', id: '1', is: row('open', 5n) },
        ]));
        const atSecond = await hoursOf(ws, shape);

        /** The two writes' deltas, as `e3 history --delta` counts them. */
        const deltas = async (at: string): Promise<unknown[]> => {
          const commits = (await recordHistory(storage, repo, at, record)).filter(({ hash }) => hash === first.commitHash || hash === second.commitHash);
          return Promise.all(commits.map(async ({ commit }) => {
            if (commit.delta.type !== 'some') assert.fail('a write names its delta');
            return summarizeDelta(storage, repo, commit.delta.value);
          }));
        };
        const said = await deltas(ws);
        assert.deepEqual((said as { target: string; insert: number; update: number; delete: number }[][]).map((targets) => targets.find(({ target }) => target === 'primary')), [
          { target: 'primary', insert: 1, update: 1, delete: 1, add: 0 },
          { target: 'primary', insert: 3, update: 0, delete: 0, add: 0 },
        ]);

        let n = 0;
        /** Holds the record as a step left it, then writes to it and holds it again. */
        const step = async (what: string, rows: [string, bigint][], at = ws): Promise<void> => {
          assert.deepEqual(await hoursOf(at, shape), rows, what);
          await verified(at, record, what);
          const next: Edit = { source: 'o', id: `${++n}`, is: row('open', BigInt(n)) };
          committed(await save(at, shape, [next]));
          assert.deepEqual(await hoursOf(at, shape), [...rows, [shape.printed(next), BigInt(n)]], `${what}, written to`);
          await verified(at, record, `${what}, written to`);
        };
        const system = async (name: string, target: Parameters<typeof recordSystemCommit>[5]['target']): Promise<void> => {
          committed(await recordSystemCommit(storage, runner, repo, ws, record, { name, target, actor: 'test:rules' }));
        };

        await system('$rollback', { commit: first.commitHash });
        await step('rolled back', atFirst);
        await system('$restore', { state: second.stateHash, applied: [] });
        await step('restored', atSecond);
        const maintained = await stateOf(ws, record);
        committed(await recordReindex(storage, runner, repo, ws, record, { actor: 'test:rules' }));
        assert.deepEqual(await stateOf(ws, record), maintained, 'a rebuild is what the writes kept');
        await step('reindexed', await hoursOf(ws, shape));
        assert.deepEqual(await deltas(ws), said, 'each write\'s delta reads as it did');

        committed(await recordCompact(storage, repo, ws, record, { actor: 'test:rules' }));
        assert.equal((await recordHistory(storage, repo, ws, record)).length, 1);
        await step('compacted', await hoursOf(ws, shape));

        const before = await hoursOf(ws, shape);
        await workspaceDeploy(storage, repo, ws, 'rules', '2.0.0', { runner });
        await step('migrated', before.map(([key, hours]) => [key, hours * 2n]));

        const held = await head(ws, record);
        const rows = await hoursOf(ws, shape);
        await workspaceCopy(storage, repo, ws, `${ws}-copy`);
        assert.deepEqual(await head(`${ws}-copy`, record), held);
        await step('copied', rows, `${ws}-copy`);

        const zip = join(dir, `${ws}.zip`);
        const backup = await workspaceExport(storage, repo, ws, zip, `backup-${record}`, '1.0.0');
        await packageImport(storage, repo, zip);
        await workspaceCreate(storage, repo, `${ws}-backup`);
        await workspaceDeploy(storage, repo, `${ws}-backup`, backup.name, backup.version, { runner });
        assert.equal((await head(`${ws}-backup`, record)).state, held.state);
        await step('deployed from its backup', rows, `${ws}-backup`);

        assert.deepEqual(await head(ws, record), held, 'and the record itself stands');
      });
    }

    it('a composite record: a reindex merges its summaries again, and puts right a merge the cache holds wrong', async () => {
      const ws = await workspace('merged-again');
      committed(await save(ws, composite, [{ source: 'a', id: '1', is: row('open', 1n) }, { source: 'b', id: '1', is: row('open', 2n) }]));
      committed(await recordReindex(storage, runner, repo, ws, 'jobs', { actor: 'test:rules' }));
      const right = await compositeState(ws);

      // The merge of the two sources that hold a row, recorded as giving one's totals alone
      const totals = right.indexes.get('totals')!;
      const inputs = [totals.sources.get('a')!, totals.sources.get('b')!];
      const { taskHash } = buildSummaryMergeTask(decodeRecordIndexObject(await storage.objects.read(repo, totals.index)), inputs.length);
      const made = await storage.refs.executionGetLatest(repo, taskHash, inputsHash(inputs));
      if (made?.type !== 'success') assert.fail('the merge ran');
      const executionId = uuidv7();
      await storage.refs.executionWrite(repo, taskHash, inputsHash(inputs), executionId, variant('success', { ...made.value, executionId, outputHash: inputs[0]! }));

      committed(await recordReindex(storage, runner, repo, ws, 'jobs', { actor: 'test:rules' }));
      assert.deepEqual(await compositeState(ws), right);
      await verified(ws, 'jobs', 'merged again');
    });
  });
});
