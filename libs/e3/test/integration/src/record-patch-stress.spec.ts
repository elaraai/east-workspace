/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A record written by many at once, each write applied in its launch by a
 * real east-c over a repository on disk (#1990, D1 to D4).
 *
 * - **Many writers** (D1): 2 to 64 at once (to 32 on macOS), on keys of their
 *   own and on one key, some of them `e3 mutate` processes. Every write
 *   acknowledged is in the commit chain once, and the chain made again one
 *   write at a time comes to the same state at every commit: the cache answers
 *   for a program it has run over that state, so its delta is applied in a
 *   launch of its own.
 * - **Beside everything else** (D2): gc of either kind, each with objects to
 *   take, reindexes, compactions,
 *   migrating deploys, copies, backups and dataflow runs. Each writer keeps to
 *   keys of its own, so what the record must hold is known whatever ran beside
 *   it: every write acknowledged, and one Save of them all comes to the same
 *   state, by its hash. A rollback undoes writes of every writer, so it has a
 *   load of its own, proved as D1's is: its chain is made again one commit at
 *   a time.
 * - **Stopped** (D3): an abort at every call a launch makes of the store, and a
 *   limit, a budget and an abort that end while its runner runs.
 * - **A soak** (D4): D2's load for `E3_TEST_SOAK_MINUTES` minutes, the host
 *   held to what it used once the load had settled.
 */

import { describe, it, beforeEach, afterEach, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { inspect } from 'node:util';
import { IntegerType, StringType, encodeBeast2For, printFor, variant } from '@elaraai/east';
import {
  LocalOrchestrator, LocalStorage, LocalTaskRunner, RepositoryBusyError, TASKS_LOCK, WorkspaceLockError,
  decodeMutationArgs, recordAsked, recordCompact, recordHistory, recordMutate, recordReindex, recordSystemCommit, repoGc, repoInit, sweepScratchDirs,
  verifyRecord, workspaceCopy, workspaceCreate, workspaceDeploy, workspaceExport, workspaceGetDataset,
  type Heard, type LockHandle, type LockOperation, type MutationOutcome, type RecordMutateOptions, type StorageBackend, type TaskRunner,
} from '@elaraai/e3-core';
import { alive, createTestDir, exitsWithin, processTree, removeTestDir, runE3Command } from './helpers.js';
import { eastCDoing, firstJobs, importJobs, jobId, jobOf, jobsOf, noScripts, patchOf, pidTo, stateOf, type Job, type Jobs } from './record-jobs.js';

const SOAK_MINUTES = Number(process.env.E3_TEST_SOAK_MINUTES ?? 0);

/** How many times as long the same writes take here as on CI's Linux machine:
 *  about four on its macOS one. */
const SLOWER = process.platform === 'darwin' ? 4 : 1;

/** What a load has run beside its writers, each at least once. */
const BESIDE = [
  'gc beside', 'gc beside, objects taken', 'gc alone', 'reindex', 'compact', 'migrating deploy', 'copy', 'backup', 'dataflow', 'read',
];
/** The Saves a load makes at least. */
const LEAST_SAVES = 50;
/** How long gc beside the writers leaves an object nothing names: longer than
 *  any write leaves one it has stored. */
const GC_WINDOW_MS = 15_000 * SLOWER;
/** What `verifyRecord` says of a migrated record whose indexes are not
 *  committed yet. */
const NO_INDEX_YET: ReadonlySet<string> = new Set(['missing_record_state_envelope', 'missing_index_state']);

const encodeId = encodeBeast2For(StringType);
const encodeInteger = encodeBeast2For(IntegerType);
const printId = printFor(StringType);

describe('a record many write at once, each write applied in its launch', { skip: noScripts }, () => {
  let dir: string;
  let repo: string;
  let storage: LocalStorage;

  beforeEach(async () => {
    dir = createTestDir();
    repo = join(dir, 'repo');
    mkdirSync(dir, { recursive: true });
    assert.ok(repoInit(repo).success);
    storage = new LocalStorage();
    launched = { answered: 0, left: [] };
    await importJobs(storage, repo, dir, 1);
  });
  afterEach(() => {
    removeTestDir(dir);
  });

  /** A workspace whose record holds these jobs, written by one Save. */
  async function workspaceOf(workspace: string, jobs: Jobs, version = 1): Promise<void> {
    await workspaceCreate(storage, repo, workspace);
    await workspaceDeploy(storage, repo, workspace, 'jobs', `${version}.0.0`, { runner: new LocalTaskRunner(repo) });
    committed(await mutate(workspace, 'patch', [patchOf(jobsOf([]), jobs)]));
  }

  /** How many launches applied or refused their delta, and why each other left
   *  it to one of its own. */
  let launched: { answered: number; left: string[] };

  /** A server's runner, which tells `launched` of each launch. */
  function server(): TaskRunner {
    const runner = new LocalTaskRunner(repo);
    const executeMutation: LocalTaskRunner['executeMutation'] = async (...args) => {
      const result = await runner.executeMutation(...args);
      if (result.apply.kind === 'left') launched.left.push(result.apply.why);
      else launched.answered++;
      return result;
    };
    return Object.create(runner, { executeMutation: { value: executeMutation } }) as TaskRunner;
  }

  /** Asserts the writes were applied in their launches: none left its delta to
   *  one of its own but by a program the cache answered for. */
  function assertLaunched(t: TestContext, atLeast: number): void {
    t.diagnostic(`${launched.answered} launches answered for their delta, ${launched.left.length} were served from the cache`);
    assert.deepEqual(launched.left.filter((why) => why !== "its program's execution was served from the cache"), []);
    assert.ok(launched.answered >= atLeast, `${launched.answered} launches, of at least ${atLeast}`);
  }

  const mutate = (
    workspace: string, mutation: 'patch' | 'add', args: Uint8Array[], options: Partial<RecordMutateOptions> = {},
    on: StorageBackend = storage, runner: TaskRunner = server(),
  ): Promise<MutationOutcome> => recordMutate(on, runner, repo, workspace, 'jobs', mutation, args, { actor: 'stress', maxRetryMs: 300_000, ...options });

  /** What a page hears of a workspace's record before it first sends a Save. */
  const heard = async (workspace: string): Promise<Heard> => (await recordAsked(storage, repo, workspace, 'jobs', [], false)).heard;

  /** A page's Save by its number, sent once each before it is answered. */
  const from = (page: string, n: number, since: Heard): Partial<RecordMutateOptions> =>
    ({ from: { page, first: BigInt(n), last: BigInt(n), since, mayBeCut: false } });

  function committed(outcome: MutationOutcome): Extract<MutationOutcome, { kind: 'committed' }> {
    assert.ok(outcome.kind === 'committed', inspect(outcome));
    return outcome;
  }

  /** Asserts each index of a workspace's record is what a rebuild holds. */
  async function assertWhole(workspace: string): Promise<void> {
    const report = await verifyRecord(storage, repo, workspace, 'jobs', { tier: 'equivalence' });
    assert.deepEqual(report.issues.map((issue) => issue.message), [], `${workspace}: each index is what a rebuild holds`);
  }

  /**
   * Makes a workspace's commits again in another, one at a time, and asserts
   * each comes to the state the workspace's came to. They are made over a store
   * of their own, as by another process, which has nothing of what the writers'
   * deltas came to. A program the cache answers for left its delta, which a
   * launch of its own then applies: some must be made so.
   *
   * @param workspace - The workspace, which nothing writes any more, its chain
   *   whole
   * @param rolledBack - The commit each rollback in it went back to, by its own
   */
  async function assertReplays(workspace: string, rolledBack: ReadonlyMap<string, string>): Promise<void> {
    const own = new LocalStorage();
    const local = new LocalTaskRunner(repo);
    /** The deltas left whose own launch is still to come, and those it applied. */
    const relays = { due: 0, applied: 0 };
    const executeMutation: LocalTaskRunner['executeMutation'] = async (...args) => {
      const result = await local.executeMutation(...args);
      if (result.apply.kind === 'left') relays.due++;
      else if (relays.due > 0) {
        relays.due--;
        relays.applied++;
      }
      return result;
    };
    const replaying = Object.create(local, { executeMutation: { value: executeMutation } }) as TaskRunner;
    await workspaceCreate(own, repo, 'control');
    await workspaceDeploy(own, repo, 'control', 'jobs', '1.0.0', { runner: replaying });
    const again = new Map<string, string>();
    let state = await stateOf(storage, repo, 'control');
    const history = (await recordHistory(storage, repo, workspace, 'jobs')).reverse();
    const states = new Map(history.map(({ hash, commit }) => [hash, commit.state]));
    for (const { hash, commit } of history) {
      if (commit.mutation === '$init') {
        again.set(hash, (await recordHistory(storage, repo, 'control', 'jobs')).at(-1)!.hash);
      } else if (commit.mutation === '$rollback') {
        const target = rolledBack.get(hash)!;
        assert.equal(commit.state, states.get(target), `$rollback ${hash}: the record is as it was at ${target}`);
        const outcome = committed(await recordSystemCommit(own, replaying, repo, 'control', 'jobs',
          { name: '$rollback', target: { commit: again.get(target)! }, actor: 'stress' }));
        again.set(hash, outcome.commitHash);
        state = outcome.stateHash;
      } else if (!commit.mutation.startsWith('$')) {
        assert.ok(commit.args.type === 'some');
        const args = decodeMutationArgs(await storage.objects.read(repo, commit.args.value));
        const outcome = committed(await mutate('control', commit.mutation as 'patch' | 'add', args, {}, own, replaying));
        again.set(hash, outcome.commitHash);
        state = outcome.stateHash;
      }
      // A deploy's and a reindex's commits leave the state as it was: a
      // maintained index is a rebuild's, byte for byte
      if (!again.has(hash)) again.set(hash, (await recordHistory(storage, repo, 'control', 'jobs', { limit: 1 }))[0]!.hash);
      if (!['$init', '$deploy'].includes(commit.mutation)) assert.equal(commit.state, state, `${commit.mutation} ${hash}`);
    }
    assert.ok(relays.applied > 0, 'some of the deltas made again are applied in launches of their own');
  }

  /** Does something again and again while `running`, about `pause` ms between
   *  one and the next. */
  async function repeat(running: () => boolean, pause: number, fn: () => Promise<void>): Promise<void> {
    while (running()) {
      await delay(pause * (0.5 + Math.random()));
      if (running()) await fn();
    }
  }

  /** Waits until each of these has ended, telling of the first that fails so
   *  that the others end too: none writes into its repository once the next
   *  test starts. */
  async function allEnded(doing: readonly Promise<void>[], failing: () => void): Promise<void> {
    const settled = await Promise.allSettled(doing.map((one) => one.catch((err: unknown) => {
      failing();
      throw err;
    })));
    for (const one of settled) if (one.status === 'rejected') throw one.reason;
  }

  /** The directories launches run in, which a launch that ended leaves none of. */
  const scratch = (): string[] => {
    const root = join(repo, 'tmp', 'scratch');
    return existsSync(root) ? readdirSync(root) : [];
  };

  // Launches grow with the square of the writers, since each commit has every
  // other in flight run again: 64 would take CI's macOS machine half of what
  // a spec file is given
  for (const writers of SLOWER === 1 ? [2, 8, 32, 64] : [2, 8, 32]) {
    it(`holds each write of ${writers} writers once, its commits made again one at a time coming to the same states`, async (t) => {
      await workspaceOf('ws', firstJobs(2_000));
      const seeded = (await recordHistory(storage, repo, 'ws', 'jobs')).length;
      const started = Date.now();

      const acknowledged: string[] = [];
      let added = 0;
      const stale: MutationOutcome[] = [];
      const contended = patchOf(jobsOf([[jobId(1), jobOf(1, 0)]]), jobsOf([[jobId(1), jobOf(1, 1)]]));
      await Promise.all([
        ...Array.from({ length: writers }, async (_, w) => {
          // Two servers, each with its own hold on the repository
          const on = w % 2 === 0 ? storage : new LocalStorage();
          const runner = server();
          const own = 2 + w;
          // A row of its own changed and another made, and one more on a row
          // every writer counts on: one of the two where many write, since
          // each commit has every other launch in flight run again
          if (writers <= 8 || w % 4 < 2) {
            acknowledged.push(committed(await mutate('ws', 'patch',
              [patchOf(jobsOf([[jobId(own), jobOf(own, 0)]]), jobsOf([[jobId(own), jobOf(own, 1 + w)], [`w-${jobId(w)}`, jobOf(w, 0)]]))], {}, on, runner)).commitHash);
          }
          if (writers <= 8 || w % 4 >= 2) {
            acknowledged.push(committed(await mutate('ws', 'add', [encodeId(jobId(0)), encodeInteger(1n)], {}, on, runner)).commitHash);
            added++;
          }
        }),
        // Others change one row from what it was before any of them did
        ...Array.from({ length: Math.min(writers, 16) }, async () => {
          stale.push(await mutate('ws', 'patch', [contended]));
        }),
        // Some are processes of their own
        ...(writers === 32 ? Array.from({ length: 4 }, async () => {
          const ran = await runE3Command(['mutate', repo, 'jobs.add', printId(jobId(0)), '1', '-w', 'ws'], dir);
          if (ran.exitCode === 0) added++;
        }) : []),
      ]);

      const landed = stale.filter((outcome) => outcome.kind === 'committed');
      assert.equal(landed.length, 1, 'of the changes made to one row as it was, one lands');
      for (const outcome of stale) {
        if (outcome.kind === 'committed') acknowledged.push(outcome.commitHash);
        else assert.ok(outcome.kind === 'conflict' && outcome.detail?.includes(jobId(1)), `the others conflict, naming the row: ${JSON.stringify(outcome)}`);
      }

      // Once every write has ended: a reindex, a rollback past one write, and a write over it
      await recordReindex(storage, new LocalTaskRunner(repo), repo, 'ws', 'jobs', { actor: 'stress' });
      const target = (await recordHistory(storage, repo, 'ws', 'jobs', { limit: 4 }))[3]!.hash;
      const rollback = committed(await recordSystemCommit(storage, new LocalTaskRunner(repo), repo, 'ws', 'jobs', { name: '$rollback', target: { commit: target }, actor: 'stress' }));
      acknowledged.push(committed(await mutate('ws', 'add', [encodeId(jobId(2)), encodeInteger(5n)])).commitHash);

      const history = (await recordHistory(storage, repo, 'ws', 'jobs')).reverse();
      const written = history.slice(seeded).filter(({ commit }) => !commit.mutation.startsWith('$'));
      const hashes = written.map(({ hash }) => hash);
      assert.equal(new Set(hashes).size, hashes.length);
      for (const hash of acknowledged) assert.equal(hashes.filter((held) => held === hash).length, 1, 'a write acknowledged is in the chain once');
      assert.equal(written.filter(({ commit }) => commit.mutation === 'add').length, added + 1, 'and no write is that was not');
      assertLaunched(t, acknowledged.length);
      await assertReplays('ws', new Map([[rollback.commitHash, target]]));
      await assertWhole('ws');
      assert.deepEqual(scratch(), []);
      t.diagnostic(`${written.length} writes landed, ${stale.length - 1} conflicted, in ${((Date.now() - started) / 1000).toFixed(1)} s, their replay included`);
    });
  }

  it('rolls back while others write, and comes to the states its commits made one at a time come to', async (t) => {
    const WRITERS = 6;
    const SAVES = 8;
    const ROLLBACKS = 6;
    await workspaceOf('ws', firstJobs(2_000));
    const seeded = (await recordHistory(storage, repo, 'ws', 'jobs')).length;

    const acknowledged: string[] = [];
    /** The commit each rollback went back to, by its own. */
    const rolledBack = new Map<string, string>();
    /** The rollbacks begun, and those ended. */
    const rollbacks = { begun: 0, ended: 0 };
    let stale = 0;
    let writing = WRITERS;
    let failed = false;
    const running = (): boolean => !failed && writing > 0;

    const writer = async (w: number): Promise<void> => {
      const on = w % 2 === 0 ? storage : new LocalStorage();
      const runner = server();
      const own = 2 + w;
      let held = jobOf(own, 0);
      /** The rollbacks that had ended when the row was last seen to be `held`. */
      let seen = 0;
      for (let save = 1; !failed && (save <= SAVES || rolledBack.size < ROLLBACKS); save++) {
        // One in three counts on a row every writer counts on, whatever state
        // it lands on
        if (save % 3 === 0) {
          acknowledged.push(committed(await mutate('ws', 'add', [encodeId(jobId(0)), encodeInteger(1n)], {}, on, runner)).commitHash);
          continue;
        }
        // The others change the writer's own row from what it last was, and
        // make another
        for (let landed = false; !landed && !failed;) {
          const { ended } = rollbacks;
          const next = jobOf(own, save);
          const outcome = await mutate('ws', 'patch',
            [patchOf(jobsOf([[jobId(own), held]]), jobsOf([[jobId(own), next], [`w-${w}-${save}`, jobOf(own, save)]]))], {}, on, runner);
          if (outcome.kind === 'committed') {
            acknowledged.push(outcome.commitHash);
            held = next;
            seen = ended;
            landed = true;
          } else {
            assert.ok(outcome.kind === 'conflict' && outcome.detail?.includes(jobId(own)), `a write that does not land names its row: ${JSON.stringify(outcome)}`);
            assert.ok(rollbacks.begun > seen, 'and only a rollback changes a row under its one writer');
            stale++;
            seen = rollbacks.ended;
            held = (await workspaceGetDataset(storage, repo, 'ws', [variant('field', 'records'), variant('field', 'jobs')]) as Jobs).get(jobId(own))!;
          }
        }
      }
    };

    await allEnded([
      ...Array.from({ length: WRITERS }, (_, w) => writer(w).finally(() => { writing--; })),
      repeat(running, 250, async () => {
        // To one of the last commits before the head, and to none from before
        // the record was filled
        const history = await recordHistory(storage, repo, 'ws', 'jobs');
        const target = history[Math.min(1 + Math.floor(Math.random() * 6), history.length - seeded)]!.hash;
        rollbacks.begun++;
        const outcome = await recordSystemCommit(storage, server(), repo, 'ws', 'jobs',
          { name: '$rollback', target: { commit: target }, actor: 'stress', maxRetryMs: 30_000 * SLOWER });
        rollbacks.ended++;
        rolledBack.set(committed(outcome).commitHash, target);
      }),
      repeat(running, 1_000, async () => {
        const outcome = await recordReindex(storage, server(), repo, 'ws', 'jobs', { actor: 'stress' });
        assert.ok(outcome.kind === 'committed' || outcome.kind === 'conflict', JSON.stringify(outcome));
      }),
      repeat(running, 1_000, async () => {
        await repoGc(storage, repo, { retention: { windowMs: GC_WINDOW_MS }, minAge: 1_000 });
      }),
      repeat(running, 300, async () => {
        const report = await verifyRecord(storage, repo, 'ws', 'jobs', { tier: 'structural' });
        assert.deepEqual(report.issues.map((issue) => issue.message), [], 'a reader sees a state whole');
      }),
    ], () => { failed = true; });

    const history = (await recordHistory(storage, repo, 'ws', 'jobs')).reverse();
    const isWrite = ({ commit }: (typeof history)[number]): boolean => !commit.mutation.startsWith('$');
    const hashesOf = (entries: typeof history): string[] => entries.map(({ hash }) => hash).sort();
    assert.deepEqual(hashesOf(history.slice(seeded).filter(isWrite)), [...acknowledged].sort(), 'the chain holds each write acknowledged once, those undone among them, and no other');
    assert.deepEqual(hashesOf(history.filter(({ commit }) => commit.mutation === '$rollback')), [...rolledBack.keys()].sort(), 'and each rollback');
    const place = new Map(history.map(({ hash }, i) => [hash, i]));
    const undone = [...rolledBack].reduce((sum, [rollback, target]) =>
      sum + history.slice(place.get(target)! + 1, place.get(rollback)).filter(isWrite).length, 0);
    assert.ok(undone > 0, 'the rollbacks undo writes');
    t.diagnostic(`${acknowledged.length} writes landed, ${rolledBack.size} rollbacks went back past ${undone}, and ${stale} writes were stale after one`);
    assertLaunched(t, acknowledged.length);
    await assertReplays('ws', rolledBack);
    await repoGc(storage, repo, { minAge: 0 });
    await assertWhole('ws');
    assert.deepEqual(scratch(), []);
  });

  /** What a load beside everything else did. */
  interface Load { saves: number; ran: Map<string, number>; slowestMs: number }

  /**
   * Writes the record from six writers for `ms`, beside everything else a
   * repository has running, and asserts what it then holds. It goes on past
   * `ms`, to three minutes at most, until it has made {@link LEAST_SAVES}
   * Saves and run each of {@link BESIDE}.
   *
   * @param each - Called about once a second, with how long the load has run
   */
  async function loadBeside(t: TestContext, ms: number, each: (elapsed: number) => void = () => {}): Promise<Load> {
    const WRITERS = 6;
    const ROWS = 3_000;
    await workspaceOf('ws', firstJobs(ROWS));
    const started = Date.now();
    const load: Load = { saves: 0, ran: new Map(), slowestMs: 0 };
    const ran = (what: string): void => { load.ran.set(what, (load.ran.get(what) ?? 0) + 1); };
    let failed = false;
    const running = (): boolean => {
      const elapsed = Date.now() - started;
      return !failed && (elapsed < ms || (elapsed < 180_000 && (load.saves < LEAST_SAVES || BESIDE.some((what) => !load.ran.has(what)))));
    };
    let version = 1;
    /** The latest version imported: the next deploy's, once its import has run. */
    let imported = 1;
    /** The deploys begun, and those ended. */
    const deploys = { begun: 0, ended: 0 };
    /** What gc beside the writers took since gc last ran alone. */
    let taken = 0;

    // What holds the repository or the workspace alone starts once what shares
    // it has ended, and waiting for it keeps nothing new from starting: so it
    // asks for a pause until it has begun, and what starts then finds it held
    let pausing = 0;
    let working = 0;
    async function work<T>(fn: () => Promise<T>): Promise<T> {
      while (pausing > 0) await delay(5);
      working++;
      try {
        return await fn();
      } finally {
        working--;
      }
    }
    /** Whether something else held the repository or the workspace: what was asked for did not run. */
    const refused = (err: unknown): boolean => err instanceof WorkspaceLockError || err instanceof RepositoryBusyError
      || (err instanceof Error && /holds this repository/.test(err.message));
    async function unlessRefused(what: string, fn: () => Promise<unknown>): Promise<void> {
      try {
        await work(fn);
        ran(what);
      } catch (err) {
        if (!refused(err)) throw err;
        ran(`${what}, refused`);
      }
    }

    const models = Array.from({ length: WRITERS }, (_, w) =>
      jobsOf([...firstJobs(ROWS)].filter((_, i) => i % WRITERS === w)));
    const writer = async (w: number): Promise<void> => {
      const on = w % 2 === 0 ? storage : new LocalStorage();
      const runner = server();
      const since = await heard('ws');
      for (let save = 1; running(); save++) {
        // Its own jobs, which lie among every other writer's: some changed, some gone, some back
        const next = jobsOf(models[w]!);
        const some = 1 + Math.floor(Math.random() ** 3 * 120);
        for (let n = 0; n < some; n++) {
          const i = w + WRITERS * Math.floor(Math.random() * (ROWS / WRITERS));
          if (Math.random() < 0.2) next.delete(jobId(i));
          else next.set(jobId(i), jobOf(i, save));
        }
        const patch = patchOf(models[w]!, next);
        for (;;) {
          const began = Date.now();
          try {
            committed(await work(() => mutate('ws', 'patch', [patch], from(`w-${w}`, save, since), on, runner)));
            load.slowestMs = Math.max(load.slowestMs, Date.now() - began);
            break;
          } catch (err) {
            if (!refused(err)) throw err;
            ran('a Save, refused');
            await delay(5 + Math.random() * 20);
          }
        }
        models[w] = next;
        load.saves++;
        await delay(Math.random() * 30);
      }
    };

    const every = (pause: number, fn: () => Promise<void>): Promise<void> => repeat(running, pause, fn);
    /** Does what holds the workspace alone, once what shares it has ended. */
    const alone = (what: string, operation: LockOperation, fn: (lock: LockHandle) => Promise<unknown>): Promise<void> => unlessRefused(what, async () => {
      pausing++;
      const lock = await storage.locks.acquire(repo, 'ws', operation, { wait: true, timeout: 20_000 }).finally(() => { pausing--; });
      if (lock === null) throw new WorkspaceLockError('ws');
      try {
        await fn(lock);
      } finally {
        await lock.release();
      }
    });
    /** The gc that last held the repository, ended or not. */
    let holding: Promise<unknown> = Promise.resolve();
    let copies = 0;
    await allEnded([
      ...Array.from({ length: WRITERS }, (_, w) => writer(w)),
      every(1_000, () => unlessRefused('gc beside', async () => {
        // It takes no lock, so nothing refuses it while the gc below holds the
        // repository. That one has no age gate, and would delete the files this
        // one is writing
        await holding;
        const { deletedObjects } = await repoGc(storage, repo, { retention: { windowMs: GC_WINDOW_MS }, minAge: 1_000 });
        if (deletedObjects > 0) ran('gc beside, objects taken');
        taken += deletedObjects;
      })),
      every(5_000, async () => {
        // It takes every object no state names, and would leave the other
        // none as old as its window: it waits until that has taken some
        if (taken === 0) return;
        taken = 0;
        pausing++;
        let gc: Promise<unknown>;
        try {
          while (working > 0) await delay(2);
          gc = repoGc(storage, repo, { minAge: 0 });
          holding = gc;
          // The pause lasts until gc holds the repository, which it does some
          // milliseconds after it is asked, and not within any number of them:
          // a write let in before then takes the tasks lock first, and gc is
          // refused for a task that is running
          let ended = false;
          void gc.then(() => { ended = true; }, () => { ended = true; });
          while (!ended && (await storage.locks.getState(repo, TASKS_LOCK)) === null) await delay(1);
        } finally {
          pausing--;
        }
        await gc;
        ran('gc alone');
      }),
      every(1_500, () => unlessRefused('reindex', async () => {
        const outcome = await recordReindex(storage, server(), repo, 'ws', 'jobs', { actor: 'stress' });
        assert.ok(outcome.kind === 'committed' || outcome.kind === 'conflict', JSON.stringify(outcome));
      })),
      every(2_500, () => unlessRefused('compact', async () => {
        const outcome = await recordCompact(storage, repo, 'ws', 'jobs', { actor: 'stress' });
        assert.ok(outcome.kind === 'committed' || outcome.kind === 'conflict', JSON.stringify(outcome));
      })),
      every(4_000, async () => {
        // A version is deployed once it is imported. An import refused, as
        // while gc holds the repository alone, leaves none to deploy: the
        // deploy would find no such package, which is no refusal
        await unlessRefused('import', async () => {
          await importJobs(storage, repo, dir, version + 1);
          imported = version + 1;
        });
        if (imported <= version) return;
        await alone('migrating deploy', variant('deployment', null), async (lock) => {
          deploys.begun++;
          await workspaceDeploy(storage, repo, 'ws', 'jobs', `${version + 1}.0.0`, { runner: server(), lock })
            .finally(() => { deploys.ended++; });
          version++;
        });
      }),
      every(3_000, () => unlessRefused('copy', async () => {
        const name = `copy-${copies++ % 3}`;
        await workspaceCopy(storage, repo, 'ws', name, { allowActiveDataflow: true });
        await assertWhole(name);
      })),
      every(4_000, () => alone('backup', variant('export', null), async (lock) => {
        const zip = join(dir, 'backup.zip');
        await workspaceExport(storage, repo, 'ws', zip, 'backup', '1.0.0', { lock });
        rmSync(zip);
      })),
      every(2_000, () => unlessRefused('dataflow', async () => {
        const orchestrator = new LocalOrchestrator(storage.runStates(repo));
        const result = await orchestrator.wait(await orchestrator.start(storage, repo, 'ws', { runner: server() }));
        assert.ok(result.success, 'the run succeeds');
      })),
      every(700, () => unlessRefused('read', async () => {
        const { ended } = deploys;
        const { issues } = await verifyRecord(storage, repo, 'ws', 'jobs', { tier: 'structural' });
        // A deploy that migrates a record commits its rows and then its
        // indexes, and a reader takes no lock: one between the two finds every
        // row and no index. It finds nothing else amiss amid a deploy
        if (issues.length > 0 && deploys.begun > ended && issues.every(({ code }) => NO_INDEX_YET.has(code))) ran("read, between a deploy's commits");
        else assert.deepEqual(issues.map((issue) => issue.message), [], 'a reader sees a state whole');
      })),
      every(1_000, async () => each(Date.now() - started)),
    ], () => { failed = true; });

    t.diagnostic(`${load.saves} Saves in ${Math.round((Date.now() - started) / 1000)} s, the slowest ${load.slowestMs} ms; ${[...load.ran].map(([what, n]) => `${what} ${n}`).join(', ')}`);
    assert.ok(load.slowestMs < GC_WINDOW_MS, 'no write is as long as gc\'s window');
    assertLaunched(t, load.saves);

    const held = jobsOf(models.flatMap((model): [string, Job][] => [...model]));
    await workspaceOf('control', held, version);
    assert.equal(await stateOf(storage, repo, 'ws'), await stateOf(storage, repo, 'control'), 'the record holds each write acknowledged, and nothing else, to the bytes one Save of them all leaves');
    await assertWhole('ws');
    assert.deepEqual(scratch(), [], 'no launch leaves its directory');
    await repoGc(storage, repo, { minAge: 0 });
    assert.equal((await repoGc(storage, repo, { minAge: 0 })).deletedObjects, 0, 'one sweep takes every object no state names');
    await assertWhole('ws');
    return load;
  }

  it('holds every write acknowledged beside gc, reindexes, compactions, deploys, copies, backups and dataflow runs', async (t) => {
    const { saves, ran } = await loadBeside(t, 25_000);
    assert.ok(saves >= LEAST_SAVES, `${saves} Saves`);
    for (const what of BESIDE) assert.ok(ran.has(what), `${what}: ran beside the writers`);
  });

  it('stops where it is aborted, at any call it makes of the store, and commits or leaves the record as it was', async (t) => {
    let rows = firstJobs(3_000);
    await workspaceOf('ws', rows);
    await workspaceOf('control', rows);
    // The control's writes are another process's: none is given what an aborted
    // one's delta came to
    const own = new LocalStorage();
    const since = await heard('ws');
    let aborted = 0;
    let at = 1;
    for (let n = 1; ; at++, n++) {
      const next = jobsOf(rows);
      for (let i = at % 10; i < 3_000; i += 10) next.set(jobId(i), jobOf(i, at));
      const patch = patchOf(rows, next);
      const was = await stateOf(storage, repo, 'ws');
      const aborting = new AbortController();
      const reached = { calls: 0 };
      const outcome = await mutate('ws', 'patch', [patch], { signal: aborting.signal, ...from('p', n, since) },
        atCall(storage, reached, at, () => aborting.abort()));
      const now = await stateOf(storage, repo, 'ws');
      // After, since a launch made before is one the cache answers here
      const wanted = committed(await mutate('control', 'patch', [patch], {}, own)).stateHash;
      if (outcome.kind === 'committed') {
        assert.equal(now, wanted, `call ${at}: committed, and the record is as the write leaves it`);
      } else {
        assert.ok(outcome.kind === 'failed' && outcome.stderr === 'aborted', `call ${at}: ${inspect(outcome)}`);
        assert.equal(now, was, `call ${at}: aborted, and the record is as it was`);
        aborted++;
        // Its page was told that it is not in, so it goes again as the next
        assert.equal((await mutate('ws', 'patch', [patch], from('p', n, since))).kind, 'not_saved', `call ${at}: aborted, it never lands`);
        n++;
      }
      assert.deepEqual(scratch(), [], `call ${at}: the launch's directory is gone`);
      assert.equal(committed(await mutate('ws', 'patch', [patch], from('p', n, since))).stateHash, wanted, `call ${at}: made again, it lands once`);
      rows = next;
      if (reached.calls < at) break;
    }
    t.diagnostic(`${at - 1} calls, the write aborted at ${aborted} of them`);
    assert.ok(aborted > 10, 'an abort stops most of them');
    await repoGc(storage, repo, { minAge: 0 });
    await assertWhole('ws');
  });

  it('commits nothing once its limit, its budget or its caller ends it as its runner runs', async (t) => {
    const rows = firstJobs(3_000);
    await workspaceOf('ws', rows);
    const was = await stateOf(storage, repo, 'ws');
    const running = join(dir, 'running');
    const next = jobsOf(rows);
    next.set(jobId(5), jobOf(5, 9));
    const patch = patchOf(rows, next);
    const eastCAsBefore = eastCDoing(dir, `${pidTo(running)}; sleep 60`);
    t.after(eastCAsBefore);
    for (const [name, options, ends] of [
      ['its limit', { limits: { timeoutMs: 2_000, maxLogBytes: 4_096 } }, (outcome) => outcome.kind === 'timed_out' && outcome.ms === 2_000],
      ['its budget', { budgetMs: 2_000 }, (outcome) => outcome.kind === 'timed_out' && outcome.ms <= 2_000],
      ['its caller', { signal: AbortSignal.timeout(6_000) }, (outcome) => outcome.kind === 'failed' && outcome.stderr === 'aborted'],
    ] as [string, Partial<RecordMutateOptions>, (outcome: MutationOutcome) => boolean][]) {
      const outcome = await mutate('ws', 'patch', [patch], options);
      assert.ok(ends(outcome), `${name}: ${JSON.stringify(outcome)}`);
      assert.ok(existsSync(running), `${name}: it ended as its runner ran`);
      assert.ok(await exitsWithin(Number(readFileSync(running, 'utf8')), 10_000), `${name}: the runner is gone`);
      rmSync(running);
      assert.equal(await stateOf(storage, repo, 'ws'), was, `${name}: the record is as it was`);
      assert.deepEqual(scratch(), [], `${name}: the launch's directory is gone`);
    }
    eastCAsBefore();
    const outcome = committed(await mutate('ws', 'patch', [patch]));
    assert.equal(outcome.stateHash, await stateOf(storage, repo, 'ws'));
    await assertWhole('ws');
  });

  it('uses no more of its host as it goes on', { skip: SOAK_MINUTES > 0 ? false : 'E3_TEST_SOAK_MINUTES is not set' }, async (t) => {
    const openFiles = (): number => existsSync('/proc/self/fd') ? readdirSync('/proc/self/fd').length : 0;
    const samples: { at: number; rss: number; files: number }[] = [];
    await loadBeside(t, SOAK_MINUTES * 60_000, (at) => samples.push({ at, rss: process.memoryUsage().rss, files: openFiles() }));
    const median = (of: number[]): number => of.sort((a, b) => a - b)[of.length >> 1]!;
    const quarter = (n: number): typeof samples => samples.slice(Math.floor((samples.length * n) / 4), Math.floor((samples.length * (n + 1)) / 4));
    const [settled, last] = [quarter(1), quarter(3)];
    const mib = (bytes: number): number => Math.round(bytes / 1024 ** 2);
    const [before, after] = [median(settled.map(({ rss }) => rss)), median(last.map(({ rss }) => rss))];
    const [files, filesAfter] = [median(settled.map((sample) => sample.files)), median(last.map((sample) => sample.files))];
    t.diagnostic(`memory ${mib(before)} then ${mib(after)} MiB, open files ${files} then ${filesAfter}, over ${samples.length} samples`);
    assert.ok(after < before * 1.5 + 100 * 1024 ** 2, 'its memory does not grow');
    assert.ok(filesAfter <= files + 20, 'nor its open files');
    assert.equal(await sweepScratchDirs(repo), 0);
    assert.deepEqual(processTree(process.pid).slice(1).filter(alive), [], 'and no process of it is left');
  });
});

/** A store that tells of one call made of its objects, refs, logs or datasets,
 *  by its number from 1, before it is made, and counts them. */
function atCall(storage: StorageBackend, reached: { calls: number }, at: number, tell: () => void): StorageBackend {
  const counting = <T extends object>(store: T): T => new Proxy(store, {
    get(target, property) {
      const member = Reflect.get(target, property) as unknown;
      if (typeof member !== 'function') return member;
      return (...args: unknown[]): unknown => {
        if (++reached.calls === at) tell();
        return Reflect.apply(member, target, args) as unknown;
      };
    },
  });
  return Object.create(storage, {
    objects: { value: counting(storage.objects) },
    refs: { value: counting(storage.refs) },
    logs: { value: counting(storage.logs) },
    datasets: { value: counting(storage.datasets) },
  }) as StorageBackend;
}
