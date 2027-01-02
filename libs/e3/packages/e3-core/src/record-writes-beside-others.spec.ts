/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * What a write of a record is answered, and what it is written over, while
 * others are at work on the record: for a plain record and a composite one, and
 * for each form of mutation, on a real runner over a local repository.
 *
 * - **A deploy that migrates the record** (#2085), and stops between two
 *   records, or finishes while a mutation is under way. 2.0.0 keeps a job's
 *   time in minutes where 1.0.0 kept hours, at one type, so only the migrations
 *   the record has had say which its rows are in: a program of the one is
 *   refused over rows of the other.
 * - **Another sending of the same Save** (#2086). Where one sending of a page's
 *   Save landed, its page is told that it is in, whatever became of another. It
 *   is told that it is not in only once the record has that written down, so
 *   that no sending of it lands later. A sending that was cut, or that threw,
 *   says neither: the page asks the record.
 *
 * What a deploy keeps of the others' writes is its contract beside another
 * writer (`contract/deploy-beside-writers.ts`), which every backend runs.
 */

import { after, before, describe, it, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import {
  ArrayType, DictType, East, IntegerType, NullType, PatchType, SortedMap, StringType, StructType, VariantType, compareFor, encodeBeast2For, variant,
  type EastType, type ValueTypeOf,
} from '@elaraai/east';
import e3, { type MutationDraft } from '@elaraai/e3';
import type { TreePath } from '@elaraai/e3-types';
import { leaseLapsed, writingRefs } from './contract/other-writers.js';
import { stopsAfter } from './contract/stopping-writes.js';
import { DatasetRefConflictError, WorkspaceLockError } from './errors.js';
import { LocalTaskRunner } from './execution/LocalTaskRunner.js';
import type { MutationResult, TaskRunner } from './execution/interfaces.js';
import { packageImport } from './package-files.js';
import { recordLoad } from './record-load.js';
import type { Heard } from './record-pages.js';
import {
  appliedMigrations, recordAsked, recordCompact, recordHistory, recordMutate, recordReindex, recordSystemCommit, type MutationOutcome,
  type RecordMutateOptions, type RecordRef,
} from './records.js';
import type { DatasetRefStore, StorageBackend } from './storage/interfaces.js';
import { LocalStorage } from './storage/local/index.js';
import { createTempDir, createTestRepo, gated, removeTempDir, removeTestRepo } from './test-helpers.js';
import { datasetWrite, workspaceGetDataset } from './trees.js';
import { uuidv7 } from './uuid.js';
import { workspaceDeploy } from './workspace-files.js';
import { workspaceCreate, workspaceGetPackage } from './workspaces.js';

/** 1.0.0 keeps a job's time in hours, and 2.0.0 in minutes; 1.1.0 is 1.0.0
 *  with every mutation of the jobs dropped. */
const VERSIONS = ['1.0.0', '1.1.0', '2.0.0'] as const;
type Version = typeof VERSIONS[number];
const perHour = (version: Version): bigint => (version === '2.0.0' ? 60n : 1n);

const Job = StructType({ time: IntegerType });
const Jobs = DictType(StringType, Job);
const Key = VariantType({ erp: StringType, own: StringType, plan: StringType });
const SourcedJobs = DictType(Key, Job);
const Delivery = ArrayType(StructType({ id: StringType, time: IntegerType }));

const encodeInteger = encodeBeast2For(IntegerType);
const encodeString = encodeBeast2For(StringType);
const encodeJobsPatch = encodeBeast2For(PatchType(Jobs));
const encodeSourcedPatch = encodeBeast2For(PatchType(SourcedJobs));

/** The mutations of a version, which may be none. */
type Mutations = Readonly<Record<string, MutationDraft<readonly EastType[]>>>;

/** A record of one job, `held`, which took an hour, and mutations that add
 *  hours to a job: `edit` and `reduce`, and `patch`, whose sender keeps the
 *  unit. */
const plainJobs = (version: Version, unit = perHour(version)) => e3.record('jobs', Jobs, {
  initial: new Map([['held', { time: unit }]]),
  indexes: (index) => ({ by_time: index.on(['time']) }),
  mutations: (mutation): Mutations => (version === '1.1.0' ? {} : {
    edit: mutation.edit(East.function([Jobs, StringType, IntegerType, e3.mutation.editType(Jobs)], NullType, ($, jobs, id, hours, edit) => {
      const job = $.let(jobs.get(id, () => ({ time: 0n })));
      $(edit.set(id, { time: job.time.add(hours.multiply(unit)) }));
    })),
    reduce: mutation.reduce(East.function([Jobs, StringType, IntegerType], Jobs, ($, jobs, id, hours) => {
      const next = $.let(jobs.copy());
      const job = $.let(jobs.get(id, () => ({ time: 0n })));
      $(next.insertOrUpdate(id, { time: job.time.add(hours.multiply(unit)) }));
      return next;
    })),
    patch: mutation.patch(),
  }),
  ...(version === '2.0.0' && {
    migrations: (migration) => [
      migration.rows('to_minutes', East.function([StringType, Job], Job, (_$, _id, job) => ({ time: job.time.multiply(60n) }))),
    ],
  }),
});

/** The same record of three sources: `own`, which holds the job, `plan`, which
 *  holds nothing, and `erp`, which is loaded. */
const compositeJobs = (version: Version, unit = perHour(version)) => e3.recordComposite('jobs', Job, {
  sources: (source) => ({
    erp: source.load(StringType, Delivery, ($, rows, _current, emit) => {
      $.for(rows, ($, row) => { $(emit.set(row.id, { time: row.time })); });
    }),
    own: source.mutations(StringType),
    plan: source.mutations(StringType),
  }),
  initial: { own: new Map([['held', { time: unit }]]), plan: new Map() },
  indexes: (index) => ({ by_time: index.on(['time']) }),
  mutations: (mutation, { state, edit }): Mutations => (version === '1.1.0' ? {} : {
    edit: mutation.edit(East.function([state, StringType, IntegerType, edit], NullType, ($, jobs, id, hours, emit) => {
      const job = $.let(jobs.get(variant('own', id), () => ({ time: 0n })));
      $(emit.set(variant('own', id), { time: job.time.add(hours.multiply(unit)) }));
    })),
    reduce: mutation.reduce(East.function([state, StringType, IntegerType], state, ($, jobs, id, hours) => {
      const next = $.let(jobs.copy());
      const key = $.const(variant('own', id), Key);
      const job = $.let(jobs.get(key, () => ({ time: 0n })));
      $(next.insertOrUpdate(key, { time: job.time.add(hours.multiply(unit)) }));
      return next;
    })),
    patch: mutation.patch(),
  }),
  ...(version === '2.0.0' && {
    migrations: (migration) => [
      migration.rows('to_minutes', East.function([Key, Job], Job, (_$, _key, job) => ({ time: job.time.multiply(60n) }))),
    ],
  }),
});

/** A second record, which a deploy of 2.0.0 migrates after the jobs. */
const shifts = (version: Version, unit = perHour(version)) => e3.record('shifts', IntegerType, {
  initial: 2n * unit,
  mutations: (mutation) => ({
    add: mutation.reduce(East.function([IntegerType, IntegerType], IntegerType, (_$, time, hours) => time.add(hours.multiply(unit)))),
  }),
  ...(version === '2.0.0' && {
    migrations: (migration) => [
      migration.value('to_minutes', East.function([IntegerType], IntegerType, (_$, time) => time.multiply(60n))),
    ],
  }),
});

const FORMS = ['edit', 'reduce', 'patch'] as const;
type Form = typeof FORMS[number];
/** Where a job is kept: a source of the composite record that mutations write.
 *  A plain record has the one place. */
type Source = 'own' | 'plan';

/** A kind of record: the package it is in, and how a job is named in it. */
interface Kind {
  readonly name: 'plain' | 'composite';
  readonly package: (version: Version) => ReturnType<typeof e3.package>;
  /** A patch that adds a job of so much time. */
  readonly adding: (source: Source, id: string, time: bigint) => Uint8Array;
  /** A job's time, of the record's rows. */
  readonly timeOf: (rows: unknown, source: Source, id: string) => bigint | undefined;
}

const KINDS: readonly Kind[] = [
  {
    name: 'plain',
    package: (version) => e3.package('plain', version, plainJobs(version), shifts(version)),
    adding: (_source, id, time) => encodeJobsPatch(variant('patch', new SortedMap([[id, variant('insert', { time })]], compareFor(StringType)))),
    timeOf: (rows, _source, id) => (rows as ValueTypeOf<typeof Jobs>).get(id)?.time,
  },
  {
    name: 'composite',
    package: (version) => e3.package('composite', version, compositeJobs(version), shifts(version)),
    adding: (source, id, time) => encodeSourcedPatch(variant('patch', new SortedMap([[variant(source, id), variant('insert', { time })]], compareFor(Key)))),
    timeOf: (rows, source, id) => (rows as ValueTypeOf<typeof SourcedJobs>).get(variant(source, id))?.time,
  },
];

/** What a write of a record is refused in, over rows another package's
 *  migrations made. */
const refusal = (record: string, applied: string, declares: string): Error => new Error(
  `record '${record}' has had migrations ${applied} applied, and the package this write was made for declares ${declares}. ` +
  'The workspace was deployed since: send it again. If it is refused again, a deploy stopped part way: deploy again.');

describe('a write of a record beside others', () => {
  let repo: string;
  let tempDir: string;
  let storage: LocalStorage;
  let runner: LocalTaskRunner;
  let workspaces = 0;

  before(async () => {
    repo = createTestRepo();
    tempDir = createTempDir();
    storage = new LocalStorage(dirname(repo));
    runner = new LocalTaskRunner(repo);
    for (const kind of KINDS) {
      for (const version of VERSIONS) {
        const zip = join(tempDir, `${kind.name}-${version}.zip`);
        await e3.export(kind.package(version), zip);
        await packageImport(storage, repo, zip);
      }
    }
  });
  after(() => {
    removeTestRepo(repo);
    removeTempDir(tempDir);
  });

  const deploy = (kind: Kind, ws: string, version: Version, backend: StorageBackend = storage): Promise<void> =>
    workspaceDeploy(backend, repo, ws, kind.name, version, { runner });

  /** A workspace of its own, at 1.0.0. */
  async function workspace(kind: Kind): Promise<string> {
    const ws = `${kind.name}-${++workspaces}`;
    await workspaceCreate(storage, repo, ws);
    await deploy(kind, ws, '1.0.0');
    return ws;
  }

  async function refOf(ws: string, record: string): Promise<RecordRef> {
    const ref = await storage.datasets.read(repo, ws, `records/${record}`);
    assert.ok(ref?.type === 'value', `${ws}: ${record} holds a state`);
    return ref.value;
  }

  /** A job's time in a workspace, or undefined for no such job. */
  async function timeIn(kind: Kind, ws: string, id: string, source: Source = 'own'): Promise<bigint | undefined> {
    const path: TreePath = [variant('field', 'records'), variant('field', 'jobs')];
    return kind.timeOf(await workspaceGetDataset(storage, repo, ws, path), source, id);
  }

  /** How many commits a mutation of the jobs has in the history. */
  const commitsOf = async (ws: string, mutation: string): Promise<number> =>
    (await recordHistory(storage, repo, ws, 'jobs')).filter(({ commit }) => commit.mutation === mutation).length;

  /** Sends eight hours of a job, as a client of the version says them. */
  const sends = (
    kind: Kind, ws: string, form: Form, id: string, options: Partial<RecordMutateOptions> = {},
    { version = '1.0.0', source = 'own', backend = storage, on = runner }:
      { version?: Version; source?: Source; backend?: StorageBackend; on?: TaskRunner } = {},
  ): Promise<MutationOutcome> => recordMutate(backend, on, repo, ws, 'jobs', form,
    form === 'patch' ? [kind.adding(source, id, 8n * perHour(version))] : [encodeString(id), encodeInteger(8n)], { actor: 'test', ...options });

  /** What a page hears of the jobs before it first sends a Save. */
  const heard = async (ws: string): Promise<Heard> => (await recordAsked(storage, repo, ws, 'jobs', [], false)).heard;

  /** A page's one Save of the jobs, by what the page had heard of them. */
  type Save = Required<Pick<RecordMutateOptions, 'from'>>;
  const saveOf = async (ws: string, page: string): Promise<Save> => ({ from: { page, first: 1n, last: 1n, since: await heard(ws), mayBeCut: false } });

  /** What the record says of a Save as its page asks, which has no answer of
   *  it: where it is not in, it never will be. */
  const asked = async (ws: string, { from }: Save): Promise<MutationOutcome> => (await recordAsked(storage, repo, ws, 'jobs', [from], true)).said[0]![0]!;

  /** A runner that `meanwhile` runs beside, and that stands still then until its
   *  launch is out of time: {@link OUT_OF_TIME}, which is soon. */
  const standsStill = (meanwhile: () => Promise<void>): TaskRunner => {
    const executeMutation: TaskRunner['executeMutation'] = async (_storage, _spec, options): Promise<MutationResult> => {
      await meanwhile();
      const signal = options!.signal!;
      if (!signal.aborted) await new Promise((resolve) => { signal.addEventListener('abort', resolve, { once: true }); });
      return { execution: { state: 'error', cached: false, cancelled: true, executionId: uuidv7() }, apply: { kind: 'left', why: 'it was stopped' } };
    };
    return Object.create(runner, { executeMutation: { value: executeMutation } }) as TaskRunner;
  };
  const OUT_OF_TIME = { limits: { timeoutMs: 20, maxLogBytes: 1024 } };

  for (const kind of KINDS) {
    describe(`of a ${kind.name} record`, () => {
      it('is refused where a deploy migrated the record and stopped before it named its package, and made once the next deploy finishes', async () => {
        let between = 0;
        for (let writes = 1, stopped = true; stopped; writes++) {
          const ws = await workspace(kind);
          const failure = await deploy(kind, ws, '2.0.0', stopsAfter(storage, writes)).then(() => null, (err: Error) => err);
          if (failure !== null) assert.equal(failure.message, 'the writer has stopped');
          stopped = failure !== null;
          const migrated = await refOf(ws, 'jobs');
          assert.deepEqual(appliedMigrations(migrated.versions), ['to_minutes'], 'the jobs are the first the deploy writes');
          if ((await workspaceGetPackage(storage, repo, ws)).version === '2.0.0') continue;
          between++;

          /** Every write of the record's rows, or of an index over them, as a
           *  client of a version makes it. */
          const rowWrites = (version: Version): [string, () => Promise<{ kind: string }>][] => [
            ['a reindex', () => recordReindex(storage, runner, repo, ws, 'jobs', { actor: 'test' })],
            ['a system commit', () => recordSystemCommit(storage, runner, repo, ws, 'jobs',
              { name: '$restore', target: { state: migrated.hash, applied: ['to_minutes'] }, actor: 'test' })],
            ...FORMS.map((form): [string, () => Promise<{ kind: string }>] => [form, () => sends(kind, ws, form, form, {}, { version })]),
            ...(kind.name === 'plain' ? [] : [
              ['a patch of a source with no rows', () => sends(kind, ws, 'patch', 'planned', {}, { version, source: 'plan' })],
              ['a load', async () => recordLoad(storage, runner, repo, ws, 'jobs', 'erp',
                await datasetWrite(storage, repo, [{ id: 'loaded', time: 8n * perHour(version) }], Delivery), { actor: 'test' })],
            ] satisfies [string, () => Promise<{ kind: string }>][]),
          ];
          for (const [name, write] of rowWrites('1.0.0')) {
            await assert.rejects(write(), refusal('jobs', '\'to_minutes\'', 'none'), `${name}, the deploy stopped after ${writes} writes`);
          }
          assert.deepEqual(await refOf(ws, 'jobs'), migrated, 'and nothing was written');
          assert.equal((await recordCompact(storage, repo, ws, 'jobs', { actor: 'test' })).kind, 'committed', 'a compaction writes no row');

          // The record it had not come to yet is the package's still
          const shiftsApplied = appliedMigrations((await refOf(ws, 'shifts')).versions);
          const adding = recordMutate(storage, runner, repo, ws, 'shifts', 'add', [encodeInteger(1n)], { actor: 'test' });
          if (shiftsApplied.length === 0) assert.equal((await adding).kind, 'committed');
          else await assert.rejects(adding, refusal('shifts', '\'to_minutes\'', 'none'));

          await deploy(kind, ws, '2.0.0');
          for (const [name, write] of rowWrites('2.0.0')) {
            const outcome = await write();
            assert.equal(outcome.kind, 'committed', `${name}, once the deploy finished: ${JSON.stringify(outcome)}`);
          }
          assert.equal(await timeIn(kind, ws, 'held'), 60n);
          for (const form of FORMS) assert.equal(await timeIn(kind, ws, form), 480n, form);
          const time = await workspaceGetDataset(storage, repo, ws, [variant('field', 'records'), variant('field', 'shifts')]);
          assert.equal(time, shiftsApplied.length === 0 ? 180n : 120n, 'an hour added to the shifts before they were migrated is migrated with them');
        }
        assert.ok(between > 1, `it stopped with the jobs migrated and the workspace naming the package before: ${between}`);
      });

      const heldBack: [Form, Source, string][] = [
        ['edit', 'own', 'an edit'], ['reduce', 'own', 'a reduce'], ['patch', 'own', 'a patch'],
        ...(kind.name === 'plain' ? [] : [['patch', 'plan', 'a patch of a source with no rows'] satisfies [Form, Source, string]]),
      ];
      for (const [form, source, name] of heldBack) {
        it(`is refused where the deploy finished while ${name} was under way, its lock having run out, and made when it is sent again`, async () => {
          const ws = await workspace(kind);
          const [computed, deployed] = [gated<void>(), gated<void>()];
          const sending = sends(kind, ws, form, 'b', {}, {
            source,
            backend: writingRefs(leaseLapsed(storage), async (...write) => {
              computed.open();
              await deployed.opened;
              return storage.datasets.writeIf(...write);
            }),
          });
          const refused = assert.rejects(sending, refusal('jobs', '\'to_minutes\'', 'none'));
          await computed.opened;
          await deploy(kind, ws, '2.0.0');
          deployed.open();
          await refused;
          assert.equal(await timeIn(kind, ws, 'b', source), undefined, 'nothing of it was written');
          assert.equal(await commitsOf(ws, form), 0);

          const again = await sends(kind, ws, form, 'b', {}, { version: '2.0.0', source });
          assert.equal(again.kind, 'committed', JSON.stringify(again));
          assert.equal(await timeIn(kind, ws, 'b', source), 480n);
          assert.equal(await timeIn(kind, ws, 'held'), 60n);
        });
      }

      /** How a second sending of a page's Save ends without landing itself,
       *  where `land` lands the first while the second is at work. */
      interface Ending {
        readonly name: string;
        readonly send: (t: TestContext, ws: string, form: Form, id: string, save: Save, land: () => Promise<void>) => Promise<MutationOutcome>;
        /** What it is answered, where the first landed, or never did: `null`. */
        readonly answered: (sending: Promise<MutationOutcome>, ws: string, first: Promise<MutationOutcome> | null) => Promise<void>;
        readonly forms?: readonly Form[];
      }
      const isCut: Ending['answered'] = async (sending) => assert.deepEqual(await sending, { kind: 'cut' });
      const endings: Ending[] = [
        {
          name: 'runs out of time in its program',
          send: (_t, ws, form, id, save, land) => sends(kind, ws, form, id, { ...save, ...OUT_OF_TIME }, { on: standsStill(land) }),
          answered: async (sending, ws, first) => {
            const answer = await sending;
            assert.deepEqual(answer, await first ?? { kind: 'timed_out', ms: 20, stderr: '', heard: await heard(ws) });
          },
        },
        {
          name: 'runs out of time as its write is refused',
          send: (_t, ws, form, id, save, land) => sends(kind, ws, form, id, { ...save, maxRetryMs: 0 }, {
            backend: writingRefs(storage, async (_repo, workspaceName, path, _ref, expected) => {
              await land();
              throw new DatasetRefConflictError(workspaceName, path, expected, null);
            }),
          }),
          answered: isCut,
        },
        ...(kind.name === 'plain' ? [] : [{
          name: 'runs out of time as it lays its patch over another\'s write',
          forms: ['patch'],
          send: async (t, ws, form, id, save, land) => {
            // The clock moves only as the case moves it: past the budget once
            // the second sending has read what it is to lay its patch over
            t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
            let reads = 0;
            const datasets = Object.create(storage.datasets, {
              readVersioned: {
                value: async (...read: Parameters<DatasetRefStore['readVersioned']>) => {
                  const ref = await storage.datasets.readVersioned(...read);
                  if (++reads === 2) {
                    await land();
                    t.mock.timers.tick(60_000);
                  }
                  return ref;
                },
              },
              writeIf: {
                value: async (...write: Parameters<DatasetRefStore['writeIf']>) => {
                  // A write of another source, which moves the record on
                  assert.equal((await sends(kind, ws, 'edit', `beside ${id}`)).kind, 'committed');
                  return storage.datasets.writeIf(...write);
                },
              },
            }) as DatasetRefStore;
            const backend = Object.create(storage, { datasets: { value: datasets } }) as StorageBackend;
            try {
              return await sends(kind, ws, form, id, { ...save, budgetMs: 60_000, maxRetryMs: 120_000 }, { source: 'plan', backend });
            } finally {
              t.mock.timers.reset();
            }
          },
          answered: isCut,
        } satisfies Ending]),
        {
          name: 'is sent while a deploy holds the workspace',
          send: async (_t, ws, form, id, save, land) => {
            await land();
            const deploying = await storage.locks.acquire(repo, ws, variant('deployment', null));
            assert.ok(deploying !== null, 'the workspace is free to hold');
            try {
              return await sends(kind, ws, form, id, save);
            } finally {
              await deploying.release();
            }
          },
          answered: (sending) => assert.rejects(sending, WorkspaceLockError),
        },
      ];

      for (const { name, send, answered, forms = FORMS } of endings) {
        it(`tells a page whose Save ${name} that it is in where an earlier sending of it landed meanwhile, and where none did that it is not, and never will be`, async (t) => {
          const ws = await workspace(kind);
          for (const form of forms) {
            const source: Source = forms === FORMS ? 'own' : 'plan';
            const id = `twice by ${form}`;
            const save = await saveOf(ws, id);
            const [computed, released] = [gated<void>(), gated<void>()];
            const first = sends(kind, ws, form, id, save, {
              source,
              backend: writingRefs(storage, async (...write) => {
                computed.open();
                await released.opened;
                return storage.datasets.writeIf(...write);
              }),
            });
            await computed.opened;
            const before = await commitsOf(ws, form);
            await answered(send(t, ws, form, id, save, async () => {
              released.open();
              await first;
            }), ws, first);
            const landed = await first;
            assert.equal(landed.kind, 'committed');
            assert.deepEqual(await asked(ws, save), landed, `${form}: asked, the record says that it is in`);
            assert.equal(await commitsOf(ws, form), before + 1, `${form}: the Save has one commit`);
            assert.equal(await timeIn(kind, ws, id, source), 8n, `${form}: and is applied once`);

            const never = `never by ${form}`;
            const unsaved = await saveOf(ws, never);
            await answered(send(t, ws, form, never, unsaved, async () => {}), ws, null);
            assert.equal((await asked(ws, unsaved)).kind, 'not_saved', form);
            assert.equal((await sends(kind, ws, form, never, unsaved, { source })).kind, 'not_saved', `${form}: nor is it taken where it comes again`);
            assert.equal(await commitsOf(ws, form), before + 1);
            assert.equal(await timeIn(kind, ws, never, source), undefined, `${form}: nothing of it was written`);
          }
        });
      }

      it('throws the error that a Save\'s write failed with, and tells its page, which asks, whether the write had landed', async () => {
        const ws = await workspace(kind);
        const reset = new Error('the connection was reset');
        for (const form of FORMS) {
          const lost = writingRefs(storage, async (...write) => {
            await storage.datasets.writeIf(...write);
            throw reset;
          });
          const save = await saveOf(ws, form);
          await assert.rejects(sends(kind, ws, form, form, save, { backend: lost }), reset);
          const [head] = await recordHistory(storage, repo, ws, 'jobs', { limit: 1 });
          assert.equal(head!.commit.mutation, form);
          const isIn = { kind: 'committed', commitHash: head!.hash, stateHash: (await refOf(ws, 'jobs')).hash, heard: await heard(ws) };
          assert.deepEqual(await asked(ws, save), isIn, form);
          assert.deepEqual(await sends(kind, ws, form, form, save), isIn, `${form}: sent again, it is not applied again`);
          assert.equal(await timeIn(kind, ws, form), 8n);

          // With no page there is nothing to ask about it by
          await assert.rejects(sends(kind, ws, form, `${form} with no page`, {}, { backend: lost }), reset);

          const unwritten = writingRefs(storage, () => Promise.reject(reset));
          const unsaved = await saveOf(ws, `${form} unwritten`);
          const held = await refOf(ws, 'jobs');
          await assert.rejects(sends(kind, ws, form, `${form} unwritten`, unsaved, { backend: unwritten }), reset);
          assert.deepEqual(await refOf(ws, 'jobs'), held);
          assert.equal((await asked(ws, unsaved)).kind, 'not_saved', form);
        }
      });

      it('answers a Save sent again after a deploy dropped its mutation as in, and a new one that there is none', async () => {
        const ws = await workspace(kind);
        const landed = new Map<Form, Save>();
        for (const form of FORMS) {
          const save = await saveOf(ws, form);
          assert.equal((await sends(kind, ws, form, form, save)).kind, 'committed');
          landed.set(form, save);
        }
        await deploy(kind, ws, '1.1.0');
        const [deployed] = await recordHistory(storage, repo, ws, 'jobs', { limit: 1 });
        for (const [form, save] of landed) {
          assert.deepEqual(await sends(kind, ws, form, form, save),
            { kind: 'committed', commitHash: deployed!.hash, stateHash: (await refOf(ws, 'jobs')).hash, heard: await heard(ws) }, form);
          const fresh = await sends(kind, ws, form, `${form} anew`, await saveOf(ws, `${form} anew`));
          assert.equal(fresh.kind, 'invalid');
          assert.equal(await timeIn(kind, ws, form), 8n);
        }
      });

      it('does not say that a Save ended without landing where that cannot be written down, since a sending of it may land yet', async () => {
        const ws = await workspace(kind);
        const throttled = new Error('the ref store is throttling');
        const backend = writingRefs(storage, () => Promise.reject(throttled));
        for (const form of FORMS) {
          const save = await saveOf(ws, form);
          await assert.rejects(sends(kind, ws, form, form, { ...save, ...OUT_OF_TIME }, { backend, on: standsStill(async () => {}) }), throttled);
          assert.equal((await sends(kind, ws, form, form, save)).kind, 'committed', form);
          assert.equal(await timeIn(kind, ws, form), 8n);
        }
      });
    });
  }
});
