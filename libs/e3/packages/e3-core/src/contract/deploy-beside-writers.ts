/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A deploy's contract beside another writer, over any backend. A lock is a
 * lease on a hosted backend, which its holder can outlive, so another writer
 * may land between any two things a deploy reads or writes: a mutation, a
 * record's first state, a value someone sets, another deploy. Each is landed
 * before each of the deploy's reads and writes in turn, and:
 *
 * - what the other writer was told it had written is there afterwards;
 * - the deploy finishes, or says that it stopped part way, and deploying again
 *   finishes it; or it began after another that it would drop a record of, and
 *   is refused, having written nothing;
 * - no program runs over rows of another package's making: 2.0.0 keeps a job's
 *   time in minutes, where 1.0.0 kept hours, at one type.
 */

import { after, before, describe, it, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DictType, East, IntegerType, NullType, SortedMap, StringType, StructType, compareFor, encodeBeast2For, equalFor, printFor, variant, type ValueTypeOf,
} from '@elaraai/east';
import e3 from '@elaraai/e3';
import { DatasetRefType, type DatasetRef, type TreePath } from '@elaraai/e3-types';
import { RecordDeployRefusedError, WorkspaceConflictError } from '../errors.js';
import { packageImport } from '../package-files.js';
import { verifyRecord } from '../record-verify.js';
import { appliedMigrations, recordHistory, recordMutate, recordSystemCommit } from '../records.js';
import { storeDatasetBytes } from '../store-collection.js';
import type { StorageBackend } from '../storage/interfaces.js';
import { workspaceGetDataset, workspaceSetDataset } from '../trees.js';
import { InProcessUnitRunner } from '../verify/sim-runner.js';
import { workspaceDeploy } from '../workspace-files.js';
import { workspaceCreate, workspaceGetPackage } from '../workspaces.js';
import { besideEachCall, leaseLapsed, writingRefs } from './other-writers.js';
import type { BackendSetup } from './setup.js';

const PKG = 'raced-pkg';
const Job = StructType({ time: IntegerType });
const Jobs = DictType(StringType, Job);
const JobsEdit = e3.mutation.editType(Jobs);

const sameJobs = equalFor(Jobs);
const printJobs = printFor(Jobs);
const byName = compareFor(StringType);
const encodeInteger = encodeBeast2For(IntegerType);
const encodeString = encodeBeast2For(StringType);

const RefsType = DictType(StringType, DatasetRefType);
const sameRefs = equalFor(RefsType);
const printRefs = printFor(RefsType);

/** A dataset's path. */
const at = (kind: 'inputs' | 'records', name: string): TreePath => [variant('field', kind), variant('field', name)];

/** What `log` is given, in hours. */
const LOGGED = 8n;

/** `log`, which adds a job of so many hours, each kept as `perHour` of the
 *  version's unit of time. */
const logging = (perHour: bigint) => East.function([Jobs, StringType, IntegerType, JobsEdit], NullType, ($, _jobs, id, hours, edit) => {
  $(edit.set(id, { time: hours.multiply(perHour) }));
});

/** 1.0.0: a job's time in hours, a record that holds nothing yet, and an input
 *  the later versions drop. */
const first = () => [
  e3.input('note', StringType, variant('value', 'one')),
  e3.input('gone', StringType, variant('value', 'g')),
  e3.record('jobs', Jobs, {
    initial: new Map([['a', { time: 1n }]]),
    mutations: (mutation) => ({ log: mutation.edit(logging(1n)) }),
  }),
  e3.record('backlog', IntegerType, {}),
];

/** 2.0.0, which migrates 1.0.0's hours to minutes, indexes the jobs, and adds
 *  an input and a record; and 3.0.0, another deploy's, which adds one more. */
const later = (version: '2.0.0' | '3.0.0') => [
  e3.input('note', StringType, variant('value', version === '2.0.0' ? 'two' : 'three')),
  e3.input('fresh', IntegerType, variant('value', 1n)),
  e3.record('jobs', Jobs, {
    initial: new Map([['a', { time: 60n }]]),
    indexes: (index) => ({ by_time: index.on(['time']) }),
    mutations: (mutation) => ({ log: mutation.edit(logging(60n)) }),
    migrations: (migration) => [
      migration.rows('to_minutes', East.function([StringType, Job], Job, (_$, _id, job) => ({ time: job.time.multiply(60n) }))),
    ],
  }),
  e3.record('backlog', IntegerType, {}),
  e3.record('extra', IntegerType, { initial: 3n }),
  ...(version === '3.0.0' ? [e3.record('theirs', IntegerType, { initial: 5n })] : []),
];

/** A workspace a deploy and another writer meet in. */
interface Raced {
  readonly storage: StorageBackend;
  readonly repo: string;
  readonly ws: string;
  readonly runner: InProcessUnitRunner;
}

/** Another writer: begun before the deploy, it lands when it is told to, and
 *  says whether it was told that it had. */
type Writer = (raced: Raced) => Promise<() => Promise<boolean>>;

/** Asserts of a workspace what the writer was told: that it landed, or that it
 *  did not. */
type Holds = (raced: Raced, landed: boolean, when: string) => Promise<void>;

/** Sends `log` of job `b`: whether it was answered as committed. A refusal is
 *  the one a write meets over rows another package's migration made. */
async function logs({ repo, ws, runner }: Raced, storage: StorageBackend): Promise<boolean> {
  try {
    const outcome = await recordMutate(storage, runner, repo, ws, 'jobs', 'log', [encodeString('b'), encodeInteger(LOGGED)], { actor: 'other' });
    assert.equal(outcome.kind, 'committed', JSON.stringify(outcome));
    return true;
  } catch (err) {
    assert.ok(err instanceof Error);
    assert.equal(err.message, 'record \'jobs\' has had migrations \'to_minutes\' applied, and the package this write was made for declares none. ' +
      'The workspace was deployed since: send it again. If it is refused again, a deploy stopped part way: deploy again.');
    return false;
  }
}

/** Asserts the jobs are what each writer that landed made of them, at the unit
 *  of the migrations they have had, and that the history says so. */
const holdsLogged: Holds = async ({ storage, repo, ws }, landed, when) => {
  const ref = await storage.datasets.read(repo, ws, 'records/jobs');
  assert.ok(ref?.type === 'value', `${when}: jobs has a state`);
  const perHour = appliedMigrations(ref.value.versions).length === 0 ? 1n : 60n;
  const expected = new SortedMap<string, ValueTypeOf<typeof Job>>([['a', { time: perHour }]], byName);
  if (landed) expected.set('b', { time: LOGGED * perHour });
  const jobs = await workspaceGetDataset(storage, repo, ws, at('records', 'jobs')) as ValueTypeOf<typeof Jobs>;
  assert.ok(sameJobs(jobs, expected), `${when}: ${printJobs(jobs)}, where ${printJobs(expected)} was expected`);
  const commits = (await recordHistory(storage, repo, ws, 'jobs')).filter(({ commit }) => commit.mutation === 'log');
  assert.equal(commits.length, landed ? 1 : 0, `${when}: the history holds the mutation as it was answered`);
};

/** Asserts a dataset holds what the writer wrote there. */
const holdsValue = (path: TreePath, value: unknown): Holds => async ({ storage, repo, ws }, landed, when) => {
  assert.ok(landed, when);
  assert.equal(await workspaceGetDataset(storage, repo, ws, path), value, when);
};

/**
 * Registers a deploy's contract beside another writer.
 *
 * @param setup - Makes a fresh backend and a repository in it for each test
 */
export function deployBesideWritersTests(setup: BackendSetup): void {
  describe('a deploy that another writer lands beside', () => {
    let dir: string;
    const zips: string[] = [];

    before(async () => {
      dir = mkdtempSync(join(tmpdir(), 'e3-contract-'));
      const packages = [
        e3.package(PKG, '1.0.0', ...first()),
        ...(['2.0.0', '3.0.0'] as const).map((version) => e3.package(PKG, version, ...later(version))),
        // `kept` declares a record, which `dropped` drops
        e3.package('kept', '1.0.0', e3.input('note', StringType, variant('value', 'one')), e3.record('count', IntegerType, {
          initial: 7n,
          mutations: (mutation) => ({ add: mutation.reduce(East.function([IntegerType, IntegerType], IntegerType, (_$, count, by) => count.add(by))) }),
        })),
        e3.package('dropped', '1.0.0', e3.input('note', StringType, variant('value', 'one'))),
      ];
      for (const [i, each] of packages.entries()) {
        const zip = join(dir, `${i}.zip`);
        await e3.export(each, zip);
        zips.push(zip);
      }
    });

    after(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    /** A fresh backend holding every package. */
    const backend = async (t: TestContext): Promise<Omit<Raced, 'ws'>> => {
      const { storage, repo } = await setup(t);
      for (const zip of zips) await packageImport(storage, repo, zip);
      return { storage, repo, runner: new InProcessUnitRunner({ repo }) };
    };

    /**
     * Deploys 2.0.0 over 1.0.0 with another writer landing before the first
     * thing the deploy reads or writes, then in another workspace before the
     * second, and so on, and once after its last; and deploys `again` after
     * each.
     *
     * @returns How many of the deploys stopped, how many finished and how many
     *   were declined, for a record they would drop; and how many of the
     *   writers were refused
     */
    const besideEach = async (
      t: TestContext, writer: Writer, holds: Holds, again: '2.0.0' | '3.0.0' = '2.0.0',
    ): Promise<{ stopped: number; finished: number; declined: number; refused: number }> => {
      const { storage, repo, runner } = await backend(t);
      const ended = { stopped: 0, finished: 0, declined: 0, refused: 0 };
      for (let nth = 0, more = true; more; nth++) {
        const raced = { storage, repo, runner, ws: `raced-${nth}` };
        await workspaceCreate(storage, repo, raced.ws);
        await workspaceDeploy(storage, repo, raced.ws, PKG, '1.0.0', { runner });
        const land = await writer(raced);
        const other: { landed: boolean | null } = { landed: null };
        let calls = 0;
        const deploying = workspaceDeploy(besideEachCall(storage, async () => {
          if (calls++ === nth) other.landed = await land();
        }), repo, raced.ws, PKG, '2.0.0', { runner });
        const failure = await deploying.then(() => null, (err: unknown) => err);
        more = other.landed !== null;
        const landed = other.landed ?? await land();
        const when = more ? `landing before read or write ${nth}` : 'landing after the deploy';
        if (!landed) ended.refused++;
        if (failure === null) ended.finished++;
        else if (failure instanceof RecordDeployRefusedError) ended.declined++;
        else {
          ended.stopped++;
          assert.ok(failure instanceof WorkspaceConflictError, `${when}, the deploy failed otherwise: ${String(failure)}`);
          assert.match(failure.message, new RegExp(`^the deploy of '${raced.ws}' stopped part way: ('[a-z/]+'|the workspace) was changed by another writer, ` +
            'and that change was not written over\\. Deploy again\\.$'));
        }
        await holds(raced, landed, when);

        await workspaceDeploy(storage, repo, raced.ws, PKG, again, { runner });
        assert.equal((await workspaceGetPackage(storage, repo, raced.ws)).version, again, when);
        await holds(raced, landed, `${when}, and deployed again`);
        const { issues } = await verifyRecord(storage, repo, raced.ws, 'jobs', { tier: 'equivalence' });
        assert.deepEqual(issues.map(({ message }) => message), [], when);
      }
      return ended;
    };

    it('keeps a mutation that took the workspace when the deploy\'s lease ran out, and runs it over no rows of another package\'s', async (t) => {
      const ended = await besideEach(t, async (raced) => () => logs(raced, leaseLapsed(raced.storage)), holdsLogged);
      assert.ok(ended.stopped > 0 && ended.finished > 0 && ended.declined === 0 && ended.refused > 0, JSON.stringify(ended));
    });

    it('keeps a mutation that began before the deploy and lands beside it, its own lease having run out', async (t) => {
      const ended = await besideEach(t, async (raced) => {
        let reached = (): void => {};
        const computed = new Promise<void>((resolve) => { reached = resolve; });
        let release = (): void => {};
        const released = new Promise<void>((resolve) => { release = resolve; });
        const answered = logs(raced, writingRefs(leaseLapsed(raced.storage), async (...write) => {
          reached();
          await released;
          return raced.storage.datasets.writeIf(...write);
        }));
        await computed;
        return () => {
          release();
          return answered;
        };
      }, holdsLogged);
      assert.ok(ended.stopped > 0 && ended.finished > 0 && ended.declined === 0 && ended.refused > 0, JSON.stringify(ended));
    });

    it('keeps the first state of a record that had none', async (t) => {
      const ended = await besideEach(t, async ({ storage, repo, ws, runner }) => async () => {
        const outcome = await recordSystemCommit(leaseLapsed(storage), runner, repo, ws, 'backlog', {
          name: '$init', target: { state: await storeDatasetBytes(storage, repo, encodeInteger(4n)), applied: [] }, actor: 'other',
        });
        assert.equal(outcome.kind, 'committed', JSON.stringify(outcome));
        return true;
      }, holdsValue(at('records', 'backlog'), 4n));
      assert.ok(ended.stopped > 0 && ended.finished > 0 && ended.declined === 0, JSON.stringify(ended));
    });

    it('keeps what someone set an input to', async (t) => {
      const ended = await besideEach(t, async ({ storage, repo, ws }) => async () => {
        await workspaceSetDataset(leaseLapsed(storage), repo, ws, at('inputs', 'note'), 'mine', StringType);
        return true;
      }, holdsValue(at('inputs', 'note'), 'mine'));
      assert.ok(ended.stopped > 0 && ended.finished > 0 && ended.declined === 0, JSON.stringify(ended));
    });

    it('leaves a workspace another deploy finished in as that deploy left it, its package and every record it added, and what was set there since', async (t) => {
      /** What each workspace held as the other deploy ended: its record, and
       *  every ref. */
      const left = new Map<string, { record: number[]; refs: SortedMap<string, DatasetRef> }>();
      const held = async ({ storage, repo, ws }: Raced) => ({
        record: [...(await storage.refs.workspaceRead(repo, ws))!],
        refs: new SortedMap([...await storage.datasets.readAll(repo, ws)], byName),
      });
      const ended = await besideEach(t, async (raced) => async () => {
        const { storage, repo, ws, runner } = raced;
        await workspaceDeploy(leaseLapsed(storage), repo, ws, PKG, '3.0.0', { runner });
        await workspaceSetDataset(leaseLapsed(storage), repo, ws, at('inputs', 'fresh'), 42n, IntegerType);
        left.set(ws, await held(raced));
        return true;
      }, async (raced, _landed, when) => {
        assert.equal((await workspaceGetPackage(raced.storage, raced.repo, raced.ws)).version, '3.0.0', `${when}: it names the other's package`);
        assert.equal(await workspaceGetDataset(raced.storage, raced.repo, raced.ws, at('records', 'theirs')), 5n, when);
        assert.equal(await workspaceGetDataset(raced.storage, raced.repo, raced.ws, at('inputs', 'fresh')), 42n, `${when}: an input it added, set since`);
        const theirs = left.get(raced.ws);
        if (theirs === undefined) return;
        left.delete(raced.ws);
        const now = await held(raced);
        assert.deepEqual(now.record, theirs.record, `${when}: the workspace's record is the other's`);
        assert.ok(sameRefs(now.refs, theirs.refs), `${when}: ${printRefs(now.refs)}, where ${printRefs(theirs.refs)} was left`);
      }, '3.0.0');
      // One that began once the other had finished would drop the record it added
      assert.ok(ended.stopped > 0 && ended.finished > 0 && ended.declined > 0, JSON.stringify(ended));
    });

    it('leaves a record it was to remove that a mutation landed on, which the next deploy removes, or gives its first state where it declares it', async (t) => {
      const { storage, repo, runner } = await backend(t);
      const count = async (ws: string): Promise<DatasetRef | null> => storage.datasets.read(repo, ws, 'records/count');
      for (const [ws, next] of [['removed', 'dropped'], ['declared', 'kept']] as const) {
        await workspaceCreate(storage, repo, ws);
        await workspaceDeploy(storage, repo, ws, 'kept', '1.0.0', { runner });

        // The mutation computed under `kept`, and lands as `count` is removed
        let landing: Promise<unknown> | undefined;
        const removing = Object.create(storage, {
          datasets: {
            value: Object.create(storage.datasets, {
              remove: {
                value: async (...removal: Parameters<StorageBackend['datasets']['remove']>) => {
                  release();
                  await landing;
                  return storage.datasets.remove(...removal);
                },
              },
            }) as StorageBackend['datasets'],
          },
        }) as StorageBackend;
        let reached = (): void => {};
        const computed = new Promise<void>((resolve) => { reached = resolve; });
        let release = (): void => {};
        const released = new Promise<void>((resolve) => { release = resolve; });
        landing = recordMutate(writingRefs(leaseLapsed(storage), async (...write) => {
          reached();
          await released;
          return storage.datasets.writeIf(...write);
        }), runner, repo, ws, 'count', 'add', [encodeInteger(1n)], { actor: 'other' }).then(({ kind }) => assert.equal(kind, 'committed'));
        await computed;
        await workspaceDeploy(removing, repo, ws, 'dropped', '1.0.0', { runner, allowDropRecords: true });
        await landing;
        assert.equal((await workspaceGetPackage(storage, repo, ws)).name, 'dropped', 'the deploy finished');
        assert.notEqual(await count(ws), null, 'the record, which the mutation wrote, is left');

        await workspaceDeploy(storage, repo, ws, next, '1.0.0', { runner });
        if (next === 'dropped') assert.equal(await count(ws), null, 'the next deploy removes it');
        else {
          assert.equal(await workspaceGetDataset(storage, repo, ws, at('records', 'count')), 7n, 'the package\'s first state');
          assert.deepEqual((await recordHistory(storage, repo, ws, 'count')).map(({ commit }) => commit.mutation), ['$init']);
        }
      }
    });
  });
}
