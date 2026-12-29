/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * gc's contract: the history it keeps and the objects it keeps, over any
 * backend, holding the repository still and beside running work.
 */

import { describe, it, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  BooleanType, DictType, East, IntegerType, OptionType, StringType, StructType, VariantType, decodeBeast2For, encodeBeast2For, equalFor, none,
  printFor, some, variant,
} from '@elaraai/east';
import e3 from '@elaraai/e3';
import {
  E3_RELEASE, FunctionObjectType, GcResultType, PackageObjectType, RecordObjectType, StopReasonType, UNIT_PLAN_KIND, WorkspaceRecordType,
  dataflowForce, decodeCollectionManifest, decodeMigrationObject, decodeMutationObject, decodeRecordObject, encodeUnitPlan,
  type DataflowRun, type PackageObject, type StopReason, type WorkspaceState,
} from '@elaraai/e3-types';
import { readDatasetWhole } from '../dataset-open.js';
import { GcReadError, ObjectNotFoundError } from '../errors.js';
import type { ExecutionLiveness } from '../execution/interfaces.js';
import { inputsHash } from '../executions.js';
import { GcStepType, collectAllRoots, repoGc, repoGcStep, touchReachable, type GcResult, type GcStep, type GcStepOptions } from '../gc.js';
import { pruneHistory } from '../history.js';
import { computeHash } from '../objects.js';
import { packageRead, packageRemove } from '../packages.js';
import { packageImport } from '../package-files.js';
import type { GcObjectEntry, StorageBackend } from '../storage/interfaces.js';
import { uuidv7, uuidv7Timestamp } from '../uuid.js';
import { storeBeforePackage } from './before-package.js';
import type { BackendSetup } from './setup.js';

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

/** A UUIDv7 minted at `ms`, the `n`th of that moment: an id of a given age. */
function idAt(ms: number, n: number): string {
  const time = ms.toString(16).padStart(12, '0');
  return `${time.slice(0, 8)}-${time.slice(8)}-7000-8000-${n.toString(16).padStart(12, '0')}`;
}

/** A directory for one test's package zips, removed when the test ends. */
function zipDir(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'e3-contract-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** The failure an object store answers a burst of requests with under load:
 *  a read that failed, of an object that is there. */
function slowDown(): Error {
  return Object.assign(new Error('Please reduce your request rate.'), { name: 'SlowDown' });
}

/**
 * Makes every whole and ranged read of one object fail as a store under load
 * fails, until the returned function restores the store's own reads.
 */
function faultReads(storage: StorageBackend, hash: string): () => void {
  const objects = storage.objects;
  const [read, readRange] = [objects.read, objects.readRange];
  objects.read = (r, h) => (h === hash ? Promise.reject(slowDown()) : read.call(objects, r, h));
  objects.readRange = (r, h, offset, length) => (h === hash ? Promise.reject(slowDown()) : readRange.call(objects, r, h, offset, length));
  return () => {
    objects.read = read;
    objects.readRange = readRange;
  };
}

/** Runs a gc beside running work to its end, every step with `options`. */
async function gcBeside(storage: StorageBackend, repo: string, options: GcStepOptions): Promise<GcResult> {
  let step: GcStep | null = null;
  for (;;) {
    const next = await repoGcStep(storage, repo, step, options);
    if (next.step === null) return next.result;
    step = next.step;
  }
}

/** Every object the store's gc scan lists, page after page. */
async function scanned(storage: StorageBackend, repo: string): Promise<Map<string, GcObjectEntry>> {
  const objects = new Map<string, GcObjectEntry>();
  let cursor: string | undefined;
  do {
    const page = await storage.repos.gcScanObjects(repo, cursor);
    for (const object of page.objects) objects.set(object.hash, object);
    cursor = page.cursor;
  } while (cursor !== undefined);
  return objects;
}

/*
 * A run leaves unnoted what was written after it began, telling the two apart
 * by the time the store gives a write against the time the run's id was
 * minted. Those are two clocks: a file's is the file system's, which can run a
 * millisecond or more ahead of `Date.now()` on Windows and behind it on Linux.
 * A case that writes beside a run waits for the clocks to agree on the order
 * it means, rather than for a time it guesses covers their difference.
 */

/** Waits until this process's clock has passed the time the store gives its
 *  latest write: a run begun after it began after every write by both clocks. */
async function pastWrites(storage: StorageBackend, repo: string): Promise<void> {
  const last = Math.max(...[...(await scanned(storage, repo)).values()].map((object) => object.lastModified));
  while (Date.now() <= last) await new Promise((resolve) => setTimeout(resolve, 1));
}

/** Writes probes until the store gives one a time at `ms` or after: what is
 *  written next is written after `ms` by the store's clock too. */
async function storePast(storage: StorageBackend, repo: string, ms: number): Promise<void> {
  for (let n = 0; ; n++) {
    const probe = await storage.objects.write(repo, new TextEncoder().encode(`a probe of the store's clock, ${n}`));
    if ((await scanned(storage, repo)).get(probe)!.lastModified >= ms) return;
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

/** A package object whose dataset refs name `values`: what roots them. */
function packageNaming(values: readonly string[]): Uint8Array {
  return encodeBeast2For(PackageObjectType)({
    tasks: new Map(),
    data: {
      structure: variant('struct', new Map()),
      refs: new Map(values.map((hash, i) => [`inputs/v${i}`, variant('value', { hash, versions: new Map() })])),
    },
    functions: new Map(), records: new Map(), sources: new Map(),
  });
}

/**
 * Registers gc's contract suite over a backend.
 *
 * @remarks
 * Every case goes through the storage interfaces, so a backend runs it over its
 * own stores by giving its own setup: the history its ref stores hold, the
 * objects its object store holds, the roots its `RepoStore` scans find, and
 * the locks gc holds the repository still with. What a backend keeps beside
 * its objects and records, which its own `gcSweepBackend` sweeps, is its own
 * suite's.
 *
 * @param setup - Makes a fresh backend and a repository in it for each test
 */
export function gcTests(setup: BackendSetup): void {
  describe('gc', () => {
    describe('the history it keeps', () => {
      const now = Date.now();
      const old = now - 30 * DAY;
      const summary = { total: 0n, completed: 0n, cached: 0n, failed: 0n, skipped: 0n, reexecuted: 0n };

      it('keeps each workspace\'s last runs, its recent ones and the run its state came from', async (t) => {
        const { storage, repo } = await setup(t);
        const pkg = await storage.objects.write(repo, encodeBeast2For(PackageObjectType)({
          tasks: new Map(), data: { structure: variant('struct', new Map()), refs: new Map() },
          functions: new Map(), records: new Map(), sources: new Map(),
        }));
        const [current, second, third, latest] = [idAt(now - 30 * DAY, 1), idAt(now - 20 * DAY, 2), idAt(now - 10 * DAY, 3), idAt(now - 60_000, 4)];
        await storage.refs.workspaceWrite(repo, 'main', encodeBeast2For(WorkspaceRecordType)(some({
          packageName: 'history', packageVersion: '1.0.0', packageHash: pkg, deployedAt: new Date(now), currentRunId: some(current),
        })), null);
        for (const runId of [current, second, third, latest]) {
          await storage.refs.dataflowRunWrite(repo, 'main', {
            runId, workspaceName: 'main', packageRef: 'history@1.0.0', startedAt: new Date(now), completedAt: none,
            status: variant('completed', {}), inputVersions: new Map(), outputVersions: none, taskExecutions: new Map(), summary,
          });
        }

        const result = await pruneHistory(storage, repo, { keepRuns: 1, keepDays: 7, dryRun: false }, now);
        assert.equal(result.deletedRuns, 2);
        assert.deepEqual(await storage.refs.dataflowRunList(repo, 'main'), [current, latest]);
      });

      it('keeps what a kept run used and what is recent or running, with each kept task\'s latest attempt, and deletes the rest with its owner and logs', async (t) => {
        const { storage, repo } = await setup(t);
        const task = 'a'.repeat(64);
        const [ran, failedSince, gone, recent, running] = [idAt(old, 1), idAt(old + 1, 2), idAt(old, 3), idAt(now - 60_000, 4), idAt(old, 5)];
        const [kept, dropped, recently, stillRunning] = ['1', '2', '3', '4'].map((c) => c.repeat(64));
        // A success a kept run used, and a failure after it, the latest.
        await storage.refs.executionWrite(repo, task, kept, ran, variant('success', {
          executionId: ran, inputHashes: [], outputHash: 'e'.repeat(64), startedAt: new Date(old), completedAt: new Date(old), peakBytes: none, plan: none, unit: false,
        }));
        await storage.refs.executionWrite(repo, task, kept, failedSince, variant('failed', {
          executionId: failedSince, inputHashes: [], startedAt: new Date(old), completedAt: new Date(old), exitCode: 1n, peakBytes: none, unit: false,
        }));
        // A success only a deleted run used, with its owner and logs.
        await storage.refs.executionWrite(repo, task, dropped, gone, variant('success', {
          executionId: gone, inputHashes: [], outputHash: 'f'.repeat(64), startedAt: new Date(old), completedAt: new Date(old), peakBytes: none, plan: none, unit: false,
        }));
        await storage.refs.executionOwnerWrite(repo, task, dropped, gone, { pid: 1n, pidStartTime: 1n, bootId: 'boot-id' });
        await storage.logs.append(repo, task, dropped, gone, 'stdout', 'what it printed\n');
        // A recent failure, and an old record still running.
        await storage.refs.executionWrite(repo, task, recently, recent, variant('failed', {
          executionId: recent, inputHashes: [], startedAt: new Date(now), completedAt: new Date(now), exitCode: 1n, peakBytes: none, unit: false,
        }));
        await storage.refs.executionWrite(repo, task, stillRunning, running, variant('running', {
          executionId: running, inputHashes: [], startedAt: new Date(old), pid: 1n, pidStartTime: 1n, bootId: 'boot-id', unit: false,
        }));
        // The kept run, the workspace's latest, used the first; an older one the second.
        await storage.refs.workspaceWrite(repo, 'main', encodeBeast2For(WorkspaceRecordType)(none), null);
        for (const [runId, executionId, inputs] of [[idAt(old, 6), gone, dropped], [idAt(old, 7), ran, kept]] as const) {
          await storage.refs.dataflowRunWrite(repo, 'main', {
            runId, workspaceName: 'main', packageRef: 'history@1.0.0', startedAt: new Date(old), completedAt: none,
            status: variant('completed', {}), inputVersions: new Map(), outputVersions: none, summary,
            taskExecutions: new Map([['t', { executionId, taskHash: task, inputsHash: inputs, cached: false, outputVersions: new Map(), executionCount: 1n }]]),
          });
        }

        const result = await pruneHistory(storage, repo, { keepRuns: 1, keepDays: 7, dryRun: false }, now);
        assert.deepEqual([result.deletedRuns, result.deletedExecutions], [1, 1]);
        assert.deepEqual(await storage.refs.executionListIds(repo, task, kept), [ran, failedSince], 'the latest attempt stays beside the one the run used');
        assert.deepEqual(await storage.refs.executionListIds(repo, task, recently), [recent]);
        assert.deepEqual(await storage.refs.executionListIds(repo, task, stillRunning), [running]);
        assert.equal(await storage.refs.executionGet(repo, task, dropped, gone), null);
        assert.equal(await storage.refs.executionOwnerRead(repo, task, dropped, gone), null);
        assert.equal((await storage.logs.read(repo, task, dropped, gone, 'stdout')).data, '');
        assert.ok(!(await storage.refs.executionList(repo)).some(({ inputsHash: inputs }) => inputs === dropped), 'nothing of it is left');
        assert.ok(result.roots.has('e'.repeat(64)) && !result.roots.has('f'.repeat(64)), 'what is kept roots its output; what goes does not');
      });

      it('keeps the units a split task\'s success names through its plans, and those of an execution that can resume', async (t) => {
        const { storage, repo } = await setup(t);
        const split = 'b'.repeat(64);
        const [inputs, resumable, abandoned] = ['c', 'd', 'e'].map((c) => c.repeat(64));
        const [x1, x2, o1, o2, y1, z1] = ['5', '6', '7', '8', '9', '0'].map((c) => c.repeat(64));
        const pieces = await storage.objects.write(repo, encodeUnitPlan({
          kind: UNIT_PLAN_KIND, task: split, inputs, stage: variant('pieces', [[x1], [x2]]), previous: none, peakBytes: none,
        }));
        const merge = await storage.objects.write(repo, encodeUnitPlan({
          kind: UNIT_PLAN_KIND, task: split, inputs, stage: variant('merge', { level: 1n, levels: 1n, groups: [{ range: none, entries: [o1, o2] }] }),
          previous: some(pieces), peakBytes: none,
        }));
        const [resumes, abandons] = await Promise.all([[resumable, y1], [abandoned, z1]].map(([over, piece]) => storage.objects.write(repo, encodeUnitPlan({
          kind: UNIT_PLAN_KIND, task: split, inputs: over!, stage: variant('pieces', [[piece!]]), previous: none, peakBytes: none,
        }))));
        // The task's success, which a kept run used, names the merge level's plan.
        const succeeded = idAt(old, 1);
        await storage.refs.executionWrite(repo, split, inputs, succeeded, variant('success', {
          executionId: succeeded, inputHashes: [], outputHash: 'e'.repeat(64), startedAt: new Date(old), completedAt: new Date(old), peakBytes: none,
          plan: some(merge), unit: false,
        }));
        await storage.refs.dataflowRunWrite(repo, 'main', {
          runId: idAt(old, 2), workspaceName: 'main', packageRef: 'history@1.0.0', startedAt: new Date(old), completedAt: none,
          status: variant('completed', {}), inputVersions: new Map(), outputVersions: none, summary,
          taskExecutions: new Map([['split', { executionId: succeeded, taskHash: split, inputsHash: inputs, cached: false, outputVersions: new Map(), executionCount: 1n }]]),
        });
        await storage.refs.workspaceWrite(repo, 'main', encodeBeast2For(WorkspaceRecordType)(none), null);
        // Two executions interrupted mid-task: one recent, one long ago.
        for (const [over, interrupted, plan] of [[resumable, idAt(now - 60_000, 3), resumes], [abandoned, idAt(old, 4), abandons]] as const) {
          await storage.refs.executionWrite(repo, split, over, interrupted, variant('interrupted', {
            executionId: interrupted, inputHashes: [], startedAt: new Date(old), completedAt: new Date(old), pid: 1n, unit: false,
            reason: { kind: variant('yielded', null), message: 'interrupted: the run yielded mid-stage' },
          }));
          await storage.refs.executionPlanWrite(repo, split, over, plan);
        }
        // Each unit's success, long ago, and a unit of nothing kept.
        const units = [inputsHash([x1]), inputsHash([x2]), inputsHash(['merge', o1, o2]), inputsHash([y1])];
        const unkept = inputsHash([z1]);
        for (const [n, unit] of [...units, unkept].entries()) {
          const id = idAt(old, 10 + n);
          await storage.refs.executionWrite(repo, split, unit, id, variant('success', {
            executionId: id, inputHashes: [], outputHash: 'f'.repeat(64), startedAt: new Date(old), completedAt: new Date(old), peakBytes: none, plan: none, unit: true,
          }));
        }

        const result = await pruneHistory(storage, repo, { keepRuns: 1, keepDays: 7, dryRun: false }, now);
        for (const unit of units) assert.equal((await storage.refs.executionListIds(repo, split, unit)).length, 1, `unit ${unit} is kept`);
        assert.deepEqual(await storage.refs.executionListIds(repo, split, unkept), []);
        assert.equal(await storage.refs.executionPlanRead(repo, split, resumable), resumes, 'the recent execution can still resume');
        assert.equal(await storage.refs.executionPlanRead(repo, split, abandoned), null);
        assert.deepEqual(await storage.refs.executionListIds(repo, split, abandoned), []);
        assert.equal(result.deletedExecutions, 2, 'the abandoned execution, and its unit');
        assert.ok(result.roots.has(merge) && result.roots.has(resumes) && !result.roots.has(abandons));
      });

      it('decides the same in a dry run, and deletes nothing, marking as if it had', async (t) => {
        const { storage, repo } = await setup(t);
        const task = 'a'.repeat(64);
        const inputs = '1'.repeat(64);
        const gone = idAt(old, 1);
        // The output only the execution keeps, as an object.
        const output = await storage.objects.write(repo, encodeBeast2For(IntegerType)(42n));
        await storage.refs.executionWrite(repo, task, inputs, gone, variant('success', {
          executionId: gone, inputHashes: [], outputHash: output, startedAt: new Date(old), completedAt: new Date(old), peakBytes: none, plan: none, unit: false,
        }));

        const dry = await repoGc(storage, repo, { minAge: 0, keepDays: 7, dryRun: true });
        assert.deepEqual([dry.deletedExecutions, dry.deletedObjects], [1, 1], 'the output goes with the execution');
        assert.deepEqual(await storage.refs.executionListIds(repo, task, inputs), [gone]);
        assert.ok(await storage.objects.exists(repo, output));

        const real = await repoGc(storage, repo, { minAge: 0, keepDays: 7 });
        assert.deepEqual([real.deletedExecutions, real.deletedObjects], [1, 1]);
        assert.deepEqual(await storage.refs.executionListIds(repo, task, inputs), []);
        assert.ok(!(await storage.objects.exists(repo, output)));
      });

      it('deletes nothing while a plan a kept execution names cannot be read, and names the plan', async (t) => {
        const { storage, repo } = await setup(t);
        const split = 'b'.repeat(64);
        const inputs = 'c'.repeat(64);
        const piece = '5'.repeat(64);
        const plan = await storage.objects.write(repo, encodeUnitPlan({
          kind: UNIT_PLAN_KIND, task: split, inputs, stage: variant('pieces', [[piece], ['6'.repeat(64)]]), previous: none, peakBytes: none,
        }));
        // A recent success, kept, names the plan; the plan alone keeps a unit
        // of long ago.
        const succeeded = idAt(now - 60_000, 1);
        await storage.refs.executionWrite(repo, split, inputs, succeeded, variant('success', {
          executionId: succeeded, inputHashes: [], outputHash: 'e'.repeat(64), startedAt: new Date(now), completedAt: new Date(now),
          peakBytes: none, plan: some(plan), unit: false,
        }));
        const unit = inputsHash([piece]);
        const unitRan = idAt(old, 2);
        await storage.refs.executionWrite(repo, split, unit, unitRan, variant('success', {
          executionId: unitRan, inputHashes: [], outputHash: 'f'.repeat(64), startedAt: new Date(old), completedAt: new Date(old),
          peakBytes: none, plan: none, unit: true,
        }));

        const restore = faultReads(storage, plan);
        try {
          await assert.rejects(repoGc(storage, repo, { minAge: 0, keepDays: 7 }), (err: unknown) => {
            assert.ok(err instanceof GcReadError, `expected a GcReadError, got ${err}`);
            assert.equal(err.hash, plan);
            assert.match(err.message, /Please reduce your request rate/);
            return true;
          });
        } finally {
          restore();
        }
        assert.deepEqual(await storage.refs.executionListIds(repo, split, unit), [unitRan], 'the unit the plan keeps is still there');

        const real = await repoGc(storage, repo, { minAge: 0, keepDays: 7 });
        assert.equal(real.deletedExecutions, 0, 'read, the plan keeps its unit');
      });

      it('deletes nothing while an execution\'s attempts cannot be read, held or in steps', async (t) => {
        const { storage, repo } = await setup(t);
        const task = 'a'.repeat(64);
        const [decided, unread] = ['1'.repeat(64), '2'.repeat(64)];
        const gone = idAt(old, 1);
        for (const [inputs, executionId] of [[decided, gone], [unread, idAt(old, 2)]] as const) {
          await storage.refs.executionWrite(repo, task, inputs, executionId, variant('failed', {
            executionId, inputHashes: [], startedAt: new Date(old), completedAt: new Date(old), exitCode: 1n, peakBytes: none, unit: false,
          }));
        }

        const refs = storage.refs;
        const listAttempts = refs.executionListAttempts;
        refs.executionListAttempts = (r, taskHash, inputs) => (equalFor(StringType)(inputs, unread)
          ? Promise.reject(slowDown())
          : listAttempts.call(refs, r, taskHash, inputs));
        const refused = new RegExp(`^Error: gc deletes nothing while it cannot read the executions of ${task}/${unread}: Please reduce your request rate\\.$`);
        try {
          await assert.rejects(repoGc(storage, repo, { minAge: 0, keepDays: 7 }), refused);
          // A step an identity: the first is decided, a step before the read
          // of the second fails
          await assert.rejects(gcBeside(storage, repo, { windowMs: HOUR, minAge: 0, keepDays: 7, pruneMs: 0, concurrency: 1 }), refused);
        } finally {
          refs.executionListAttempts = listAttempts;
        }
        assert.deepEqual(await storage.refs.executionListIds(repo, task, decided), [gone], 'nothing was deleted without it');
      });

      it('records an attempt its runner says cannot finish interrupted, as the cache\'s probe does, and prunes it as any that ended', async (t) => {
        const { storage, repo } = await setup(t);
        const task = 'a'.repeat(64);
        const recent = now - 60_000;
        const [ownerGone, hostStopped, longGone, live] = [idAt(recent, 1), idAt(recent, 2), idAt(old, 3), idAt(old, 4)];
        const inputsOf = new Map([[ownerGone, '1'.repeat(64)], [hostStopped, '2'.repeat(64)], [longGone, '3'.repeat(64)], [live, '4'.repeat(64)]]);
        for (const [executionId, inputs] of inputsOf) {
          await storage.refs.executionWrite(repo, task, inputs, executionId, variant('running', {
            executionId, inputHashes: [], startedAt: new Date(old), pid: 1n, pidStartTime: 1n, bootId: 'boot-id', unit: false,
          }));
        }
        // The runner's judgement: one can still finish, a host stopped one,
        // and the owners of the rest are gone
        const stopped: StopReason = { kind: variant('host', 'container_stopped'), message: 'interrupted: its container stopped' };
        const answers = new Map<string, boolean | StopReason>([[live, true], [hostStopped, stopped]]);
        const executionAlive: ExecutionLiveness = (_storage, _task, _inputs, running) => Promise.resolve(answers.get(running.executionId) ?? false);
        const statusOf = (executionId: string) => storage.refs.executionGet(repo, task, inputsOf.get(executionId)!, executionId);

        const unjudged = await repoGc(storage, repo, { minAge: 0, keepDays: 7 });
        assert.equal(unjudged.deletedExecutions, 0, 'without a judgement, every attempt recorded running is kept');

        const dry = await repoGc(storage, repo, { minAge: 0, keepDays: 7, dryRun: true, executionAlive });
        assert.equal(dry.deletedExecutions, 1, 'a dry run decides as if each that cannot finish were recorded so: the one long ago goes');
        for (const executionId of inputsOf.keys()) assert.equal((await statusOf(executionId))?.type, 'running', 'and writes nothing');

        // Beside running work, each that cannot finish is recorded so, with why
        // and its log's last line saying it, and the one long ago goes
        const result = await repoGc(storage, repo, { minAge: 0, keepDays: 7, retention: { windowMs: HOUR }, executionAlive });
        assert.equal(result.deletedExecutions, 1);
        assert.deepEqual(await storage.refs.executionListIds(repo, task, inputsOf.get(longGone)!), []);
        const ownersGone: StopReason = {
          kind: variant('owner_gone', null), message: 'interrupted: its runner and the process or browser tab that owned it are gone',
        };
        for (const [executionId, reason] of [[ownerGone, ownersGone], [hostStopped, stopped]] as const) {
          const status = await statusOf(executionId);
          assert.ok(status?.type === 'interrupted' && equalFor(StopReasonType)(status.value.reason, reason),
            `${executionId} is recorded interrupted, saying why: ${status === null ? 'none' : status.type}`);
          const log = await storage.logs.read(repo, task, inputsOf.get(executionId)!, executionId, 'stderr');
          assert.equal(log.data, `e3: ${reason.message}\n`);
        }
        assert.equal((await statusOf(live))?.type, 'running', 'one that can still finish is kept as it is');
        assert.deepEqual((await storage.refs.executionListRunning(repo, task)).map(({ inputsHash: inputs }) => inputs), [inputsOf.get(live)],
          'and is all the task runs');
      });

      it('takes an execution whose record does not decode for one that keeps nothing, and deletes it', async (t) => {
        const { storage, repo, damage } = await setup(t);
        if (damage === undefined) return t.skip('the setup cannot leave a record that does not decode');
        const task = 'a'.repeat(64);
        const inputs = '1'.repeat(64);
        const corrupt = idAt(old, 1);
        const output = await storage.objects.write(repo, encodeBeast2For(IntegerType)(7n));
        await storage.refs.executionWrite(repo, task, inputs, corrupt, variant('success', {
          executionId: corrupt, inputHashes: [], outputHash: output, startedAt: new Date(old), completedAt: new Date(old), peakBytes: none, plan: none, unit: false,
        }));
        await damage.execution(task, inputs, corrupt);

        const result = await repoGc(storage, repo, { minAge: 0, keepDays: 7 });
        assert.deepEqual([result.deletedExecutions, result.deletedObjects], [1, 1], 'it goes, and so does what only it named');
        assert.deepEqual(await storage.refs.executionListIds(repo, task, inputs), []);
      });

      it('refuses a history it cannot count', async (t) => {
        const { storage, repo } = await setup(t);
        await assert.rejects(repoGc(storage, repo, { keepRuns: -1 }), {
          name: 'RangeError', message: 'gc: keepRuns must be a whole number of zero or more, got -1',
        });
        await assert.rejects(repoGc(storage, repo, { keepDays: 1.5 }), {
          name: 'RangeError', message: 'gc: keepDays must be a whole number of zero or more, got 1.5',
        });
      });
    });

    describe('the objects it keeps', () => {
      it('returns zero counts for an empty repository', async (t) => {
        const { storage, repo } = await setup(t);
        const result = await repoGc(storage, repo);

        assert.equal(result.deletedObjects, 0);
        assert.equal(result.deletedPartials, 0);
        assert.equal(result.retainedObjects, 0);
        assert.equal(result.bytesFreed, 0);
      });

      it('deletes an object nothing names, once it is old enough', async (t) => {
        const { storage, repo } = await setup(t);
        const data = new Uint8Array([1, 2, 3, 4, 5]);
        const hash = await storage.objects.write(repo, data);
        assert.deepEqual(new Uint8Array(await storage.objects.read(repo, hash)), data);

        const result = await repoGc(storage, repo, { minAge: 0 });

        assert.equal(result.deletedObjects, 1);
        assert.equal(result.retainedObjects, 0);
        assert.ok(result.bytesFreed > 0);
        await assert.rejects(storage.objects.read(repo, hash), ObjectNotFoundError);
      });

      it('deletes every object nothing names', async (t) => {
        const { storage, repo } = await setup(t);
        for (const byte of [1, 2, 3]) await storage.objects.write(repo, new Uint8Array([byte]));

        const result = await repoGc(storage, repo, { minAge: 0 });

        assert.equal(result.deletedObjects, 3);
        assert.equal(result.retainedObjects, 0);
      });

      it('skips an object younger than the age gate', async (t) => {
        const { storage, repo } = await setup(t);
        const hash = await storage.objects.write(repo, new Uint8Array([42]));

        const result = await repoGc(storage, repo, { minAge: 60000 });

        assert.equal(result.deletedObjects, 0);
        assert.equal(result.skippedYoung, 1);
        assert.deepEqual(new Uint8Array(await storage.objects.read(repo, hash)), new Uint8Array([42]));
      });

      it('reports but deletes nothing in a dry run', async (t) => {
        const { storage, repo } = await setup(t);
        const data = new Uint8Array([10, 20, 30]);
        const hash = await storage.objects.write(repo, data);

        const result = await repoGc(storage, repo, { minAge: 0, dryRun: true });

        assert.equal(result.deletedObjects, 1);
        assert.ok(result.bytesFreed > 0);
        assert.deepEqual(new Uint8Array(await storage.objects.read(repo, hash)), data);
      });

      it('retains what a package names', async (t) => {
        const { storage, repo } = await setup(t);
        const zip = join(zipDir(t), 'gc-test.zip');
        await e3.export(e3.package('gc-test', '1.0.0', e3.input('greeting', StringType, variant('value', 'hello'))), zip);
        const imported = await packageImport(storage, repo, zip);

        const result = await repoGc(storage, repo, { minAge: 0 });

        assert.equal(result.deletedObjects, 0);
        assert.ok(result.retainedObjects >= 2, `Expected at least 2 retained objects, got ${result.retainedObjects}`);
        assert.ok((await storage.objects.read(repo, imported.packageHash)).length > 0);
      });

      it('stops, deleting nothing, when a read of an object it reaches fails for any reason but its absence', async (t) => {
        // One read of the package object fails as an object store answers a
        // burst of requests. Read as the object's absence, the mark would stop
        // there, and the sweep delete the package and everything it names.
        const { storage, repo } = await setup(t);
        const zip = join(zipDir(t), 'gc-read-fault.zip');
        await e3.export(e3.package('gc-read-fault', '1.0.0', e3.input('salutation', StringType, variant('value', 'hello'))), zip);
        const imported = await packageImport(storage, repo, zip);
        const before = (await storage.objects.list(repo)).sort();

        const restore = faultReads(storage, imported.packageHash);
        try {
          await assert.rejects(repoGc(storage, repo, { minAge: 0 }), (err: unknown) => {
            assert.ok(err instanceof GcReadError, `expected a GcReadError, got ${err}`);
            assert.equal(err.hash, imported.packageHash);
            assert.equal(err.undecodable, false);
            assert.match(err.message, new RegExp(`cannot read object ${imported.packageHash}.*Please reduce your request rate`));
            return true;
          });
        } finally {
          restore();
        }

        assert.deepEqual((await storage.objects.list(repo)).sort(), before, 'every object is still there');
        await packageRead(storage, repo, 'gc-read-fault', '1.0.0');
        assert.equal((await repoGc(storage, repo, { minAge: 0 })).deletedObjects, 0, 'read, the package keeps what it names');
      });

      it('stops, deleting nothing, when an object it reaches names other objects and does not decode', async (t) => {
        // A package object cut short: its head says it is a package, which
        // names other objects, and it does not decode, so what it names cannot
        // be known.
        const { storage, repo } = await setup(t);
        const value = await storage.objects.write(repo, encodeBeast2For(StringType)('what the package names'));
        const whole = encodeBeast2For(PackageObjectType)({
          tasks: new Map(),
          data: { structure: variant('struct', new Map()), refs: new Map([['data', variant('value', { hash: value, versions: new Map() })]]) },
          functions: new Map(), records: new Map(), sources: new Map(),
        });
        const broken = await storage.objects.write(repo, whole.subarray(0, whole.length - 1));
        await storage.refs.packageWrite(repo, 'broken', '1.0.0', broken);
        const orphan = await storage.objects.write(repo, new Uint8Array([1, 2, 3]));

        await assert.rejects(repoGc(storage, repo, { minAge: 0 }), (err: unknown) => {
          assert.ok(err instanceof GcReadError, `expected a GcReadError, got ${err}`);
          assert.equal(err.hash, broken);
          assert.equal(err.undecodable, true);
          assert.match(err.message, new RegExp(`object ${broken} names other objects and does not decode`));
          return true;
        });
        for (const hash of [broken, value, orphan]) assert.ok(await storage.objects.exists(repo, hash), `${hash} is still there`);
      });

      it('deletes what only a removed package named', async (t) => {
        const { storage, repo } = await setup(t);
        const zip = join(zipDir(t), 'remove-gc.zip');
        await e3.export(e3.package('remove-gc', '1.0.0'), zip);
        const imported = await packageImport(storage, repo, zip);
        await packageRemove(storage, repo, 'remove-gc', '1.0.0');

        const result = await repoGc(storage, repo, { minAge: 0 });

        assert.equal(result.deletedObjects, imported.objectCount);
        assert.equal(result.retainedObjects, 0);
      });

      it('retains what a removed package shares with a kept one', async (t) => {
        const { storage, repo } = await setup(t);
        const dir = zipDir(t);
        for (const name of ['shared-a', 'shared-b']) {
          await e3.export(e3.package(name, '1.0.0'), join(dir, `${name}.zip`));
          await packageImport(storage, repo, join(dir, `${name}.zip`));
        }
        await packageRemove(storage, repo, 'shared-a', '1.0.0');

        const result = await repoGc(storage, repo, { minAge: 0 });

        assert.ok(result.retainedObjects >= 1);
      });

      it('keeps a function\'s body while its package is kept (PackageObject → FunctionObject → bodyIr)', async (t) => {
        const { storage, repo } = await setup(t);
        const zip = join(zipDir(t), 'fn-gc.zip');
        const double = e3.function('double', East.function([IntegerType], IntegerType, ($, x) => x.multiply(2n)));
        await e3.export(e3.package('fn-gc', '1.0.0', double), zip);
        await packageImport(storage, repo, zip);

        const result = await repoGc(storage, repo, { minAge: 0 });
        assert.equal(result.deletedObjects, 0);

        const pkg = await packageRead(storage, repo, 'fn-gc', '1.0.0');
        const fnHash = pkg.functions.get('double');
        assert.ok(fnHash, 'functions map lost');
        const fn = decodeBeast2For(FunctionObjectType)(Buffer.from(await storage.objects.read(repo, fnHash)));
        assert.ok((await storage.objects.read(repo, fn.bodyIr)).length > 0, 'bodyIr object lost');
      });

      it('deletes a function once its package is removed', async (t) => {
        const { storage, repo } = await setup(t);
        const zip = join(zipDir(t), 'fn-gc-rm.zip');
        const triple = e3.function('triple', East.function([IntegerType], IntegerType, ($, x) => x.multiply(3n)));
        await e3.export(e3.package('fn-gc-rm', '1.0.0', triple), zip);
        const imported = await packageImport(storage, repo, zip);
        await packageRemove(storage, repo, 'fn-gc-rm', '1.0.0');

        const result = await repoGc(storage, repo, { minAge: 0 });
        assert.equal(result.deletedObjects, imported.objectCount);
      });

      it('keeps a record\'s migrations, their functions and a split step\'s program (PackageObject → RecordObject → MigrationObject → IR)', async (t) => {
        const { storage, repo } = await setup(t);
        const RowType = StructType({ title: StringType });
        const plans = e3.record('plans', DictType(StringType, RowType), {
          initial: new Map(),
          migrations: (migration) => [
            migration.rows('retitle', East.function([StringType, RowType], RowType, ($, _id, row) => ({ title: row.title }))),
          ],
        });
        const zip = join(zipDir(t), 'migration-gc.zip');
        await e3.export(e3.package('migration-gc', '1.0.0', plans), zip);
        await packageImport(storage, repo, zip);

        const result = await repoGc(storage, repo, { minAge: 0 });
        assert.equal(result.deletedObjects, 0);

        const pkg = await packageRead(storage, repo, 'migration-gc', '1.0.0');
        const record = decodeRecordObject(await storage.objects.read(repo, pkg.records.get('plans')!));
        const step = decodeMigrationObject(await storage.objects.read(repo, record.migrations[0]!.migration));
        assert.ok((await storage.objects.read(repo, step.bodyIr)).length > 0, 'the function survives');
        assert.ok((await storage.objects.read(repo, step.programIr)).length > 0, 'the program a split step runs survives');
      });

      it('keeps what a package an earlier release exported names, installed and deployed nowhere', async (t) => {
        const { storage, repo } = await setup(t);
        const Counts = DictType(StringType, IntegerType);
        const zip = join(zipDir(t), 'earlier-gc.zip');
        await e3.export(e3.package('earlier-gc', '1.0.0', e3.record('counts', Counts, {
          initial: new Map(),
          mutations: (mutation) => ({
            clear: mutation.reduce(East.function([Counts], Counts, ($, _state) => $.const(new Map(), Counts))),
          }),
        })), zip);
        await packageImport(storage, repo, zip);
        // The package and its record as e3 exported them before records had sources
        const pkg = await packageRead(storage, repo, 'earlier-gc', '1.0.0');
        const { sources: _none, ...record } = decodeRecordObject(await storage.objects.read(repo, pkg.records.get('counts')!));
        const { sources: _sources, ...fields } = RecordObjectType.fields;
        const earlier = await storage.objects.write(repo, encodeBeast2For(StructType(fields))(record));
        await storage.refs.packageWrite(repo, 'earlier-gc', '1.0.0', await storage.objects.write(repo,
          encodeBeast2For(PackageObjectType)({ ...pkg, records: new Map([['counts', earlier]]) })));

        // The package and record objects it replaced go, and nothing else
        assert.equal((await repoGc(storage, repo, { minAge: 0 })).deletedObjects, 2);
        const clear = decodeMutationObject(await storage.objects.read(repo, record.mutations.get('clear')!));
        for (const hash of [clear.bodyIr, clear.programIr]) {
          if (hash !== '') assert.ok(await storage.objects.exists(repo, hash), `${hash}, which its mutation names, is still there`);
        }
      });

      it('keeps every function that runs before a program, with its merge, whatever names it — a task, a mutation or a load — and deletes them with their package', async (t) => {
        const { storage, repo } = await setup(t);
        const { programs } = await storeBeforePackage(storage, repo, 'before');
        assert.equal(programs.length, 16, 'four programs, each itself, the two functions before it and the merge of one');

        assert.equal((await repoGc(storage, repo, { minAge: 0 })).deletedObjects, 0);
        for (const hash of programs) assert.ok(await storage.objects.exists(repo, hash), `${hash} is still there`);

        await packageRemove(storage, repo, 'before', '1.0.0');
        const swept = await repoGc(storage, repo, { minAge: 0 });
        assert.equal(swept.retainedObjects, 0);
        for (const hash of programs) assert.equal(await storage.objects.exists(repo, hash), false, `${hash} went with its package`);
      });

      it('retains what a package names through its refs (PackageObject → value)', async (t) => {
        const { storage, repo } = await setup(t);
        const value = await storage.objects.write(repo, encodeBeast2For(StringType)('hello world'));
        const pkg = await storage.objects.write(repo, encodeBeast2For(PackageObjectType)({
          tasks: new Map(),
          data: {
            structure: variant('struct', new Map()),
            refs: new Map([['data', variant('value', { hash: value, versions: new Map() })]]),
          },
          functions: new Map(),
          records: new Map(), sources: new Map(),
        } as PackageObject));
        await storage.refs.packageWrite(repo, 'transitive', '1.0.0', pkg);

        const result = await repoGc(storage, repo, { minAge: 0 });

        assert.equal(result.deletedObjects, 0);
        assert.equal(result.retainedObjects, 2);
        await storage.objects.read(repo, pkg);
        await storage.objects.read(repo, value);
      });

      it('deletes what no package names beside what one does', async (t) => {
        const { storage, repo } = await setup(t);
        const pkg = await storage.objects.write(repo, encodeBeast2For(PackageObjectType)({
          tasks: new Map(),
          data: { structure: variant('struct', new Map()), refs: new Map() },
          functions: new Map(),
          records: new Map(), sources: new Map(),
        } as PackageObject));
        const orphan = await storage.objects.write(repo, new Uint8Array([77, 88, 99]));
        await storage.refs.packageWrite(repo, 'graph-test', '1.0.0', pkg);

        const result = await repoGc(storage, repo, { minAge: 0 });

        assert.equal(result.deletedObjects, 1);
        assert.equal(result.retainedObjects, 1);
        await storage.objects.read(repo, pkg);
        await assert.rejects(storage.objects.read(repo, orphan), ObjectNotFoundError);
      });

      it('retains what an execution it keeps names', async (t) => {
        const { storage, repo } = await setup(t);
        const data = new Uint8Array([11, 22, 33]);
        const hash = await storage.objects.write(repo, data);
        // A recent success, which the history keeps.
        const executionId = uuidv7();
        await storage.refs.executionWrite(repo, 'a'.repeat(64), 'b'.repeat(64), executionId, variant('success', {
          executionId,
          inputHashes: ['b'.repeat(64)],
          outputHash: hash,
          startedAt: new Date(),
          completedAt: new Date(),
          peakBytes: none,
          plan: none,
          unit: false,
        }));

        const result = await repoGc(storage, repo, { minAge: 0 });

        assert.equal(result.deletedObjects, 0);
        assert.equal(result.retainedObjects, 1);
        assert.deepEqual(new Uint8Array(await storage.objects.read(repo, hash)), data);
      });

      it('roots a split task\'s plan through its sidecar until the execution clears it', async (t) => {
        const { storage, repo } = await setup(t);
        const taskHash = 'a'.repeat(64);
        const inputs = 'b'.repeat(64);
        // The execution was interrupted mid-task, and can resume.
        const interrupted = uuidv7();
        await storage.refs.executionWrite(repo, taskHash, inputs, interrupted, variant('interrupted', {
          executionId: interrupted, inputHashes: [], startedAt: new Date(), completedAt: new Date(), pid: 1n, unit: false,
          reason: { kind: variant('yielded', null), message: 'interrupted: the run yielded mid-stage' },
        }));
        const piece = await storage.objects.write(repo, encodeBeast2For(StringType)('a piece of the input'));
        const plan = await storage.objects.write(repo, encodeUnitPlan({
          kind: UNIT_PLAN_KIND,
          task: taskHash,
          inputs,
          stage: variant('pieces', [[piece]]),
          previous: none,
          peakBytes: none,
        }));
        await storage.refs.executionPlanWrite(repo, taskHash, inputs, plan);

        const kept = await repoGc(storage, repo, { minAge: 0 });
        assert.equal(kept.deletedObjects, 0, 'a plan the execution can resume from keeps what it names');
        await storage.objects.read(repo, plan);
        await storage.objects.read(repo, piece);

        await storage.refs.executionPlanWrite(repo, taskHash, inputs, null);
        assert.equal(await storage.refs.executionPlanRead(repo, taskHash, inputs), null);
        const swept = await repoGc(storage, repo, { minAge: 0 });
        assert.equal(swept.deletedObjects, 2, 'the plan and its piece go once the execution has ended');
      });

      it('refuses while a dataflow holds a workspace\'s dataflow lock, releasing the locks it took', async (t) => {
        const { storage, repo } = await setup(t);
        for (const ws of ['first', 'second']) await storage.refs.workspaceWrite(repo, ws, encodeBeast2For(WorkspaceRecordType)(none), null);

        const run = await storage.locks.acquire(repo, 'second#dataflow', variant('dataflow', null));
        assert.ok(run, 'the run holds its dataflow lock');
        try {
          await assert.rejects(
            repoGc(storage, repo, { minAge: 0 }),
            { message: "gc: a dataflow is running in workspace 'second' — retry when it finishes" },
          );
          const first = await storage.locks.acquire(repo, 'first#dataflow', variant('dataflow', null));
          assert.ok(first, 'gc released the lock it had taken before refusing');
          await first.release();
        } finally {
          await run.release();
        }

        await repoGc(storage, repo, { minAge: 0 });
        for (const ws of ['first', 'second']) {
          const lock = await storage.locks.acquire(repo, `${ws}#dataflow`, variant('dataflow', null));
          assert.ok(lock, `gc released ${ws}'s dataflow lock`);
          await lock.release();
        }
      });

      it('marks a workspace dataset header-first: retained, never read whole', async (t) => {
        const { storage, repo } = await setup(t);
        const datasetHash = await storage.objects.write(repo, encodeBeast2For(StructType({ name: StringType }))({ name: 'y'.repeat(100_000) }));
        const pkgHash = await storage.objects.write(repo, encodeBeast2For(PackageObjectType)({
          tasks: new Map(), data: { structure: variant('struct', new Map()), refs: new Map() },
          functions: new Map(), records: new Map(), sources: new Map(),
        } as PackageObject));
        await storage.refs.workspaceWrite(repo, 'reader', encodeBeast2For(WorkspaceRecordType)(some({
          packageName: 'test-pkg',
          packageVersion: '1.0.0',
          packageHash: pkgHash,
          deployedAt: new Date(),
          currentRunId: none,
        })), null);
        await storage.datasets.write(repo, 'reader', 'big', variant('value', { hash: datasetHash, versions: new Map() }));

        const objects = storage.objects;
        const read = objects.read.bind(objects);
        let datasetReads = 0;
        objects.read = (r: string, hash: string) => {
          if (hash === datasetHash) datasetReads++;
          return read(r, hash);
        };

        const result = await repoGc(storage, repo, { minAge: 0 });

        assert.equal(result.deletedObjects, 0);
        assert.equal(result.retainedObjects, 2);
        assert.equal(datasetReads, 0, 'the dataset is classified from its head');
      });

      it('retains what a deployed workspace\'s state and dataset refs name', async (t) => {
        const { storage, repo } = await setup(t);
        const valueHash = await storage.objects.write(repo, new Uint8Array([44, 55, 66]));
        const pkgHash = await storage.objects.write(repo, encodeBeast2For(PackageObjectType)({
          tasks: new Map(), data: { structure: variant('struct', new Map()), refs: new Map() },
          functions: new Map(), records: new Map(), sources: new Map(),
        } as PackageObject));
        const state: WorkspaceState = {
          packageName: 'test-pkg',
          packageVersion: '1.0.0',
          packageHash: pkgHash,
          deployedAt: new Date(),
          currentRunId: none,
        };
        await storage.refs.workspaceWrite(repo, 'myworkspace', encodeBeast2For(WorkspaceRecordType)(some(state)), null);
        await storage.datasets.write(repo, 'myworkspace', 'some-dataset', variant('value', { hash: valueHash, versions: new Map() }));

        const result = await repoGc(storage, repo, { minAge: 0 });

        assert.equal(result.deletedObjects, 0);
        assert.equal(result.retainedObjects, 2);
        await storage.objects.read(repo, valueHash);
        await storage.objects.read(repo, pkgHash);
      });

      it('deletes nothing while it cannot read what a deployed workspace is served from', async (t) => {
        // A deployed workspace whose package does not read: what its state is
        // served from cannot be known, so no history is pruned, and no object
        // swept, rather than on a guess.
        const { storage, repo } = await setup(t);
        const junk = await storage.objects.write(repo, new Uint8Array([77, 88, 99]));
        await storage.refs.workspaceWrite(repo, 'broken', encodeBeast2For(WorkspaceRecordType)(some({
          packageName: 'test-pkg',
          packageVersion: '1.0.0',
          packageHash: junk,
          deployedAt: new Date(),
          currentRunId: none,
        })), null);
        const orphan = await storage.objects.write(repo, new Uint8Array([1, 2, 3]));

        await assert.rejects(repoGc(storage, repo, { minAge: 0 }),
          /^Error: gc deletes nothing while it cannot read what workspace 'broken' is served from: /);
        await storage.objects.read(repo, orphan);
      });

      it('passes over a workspace nothing is deployed to', async (t) => {
        const { storage, repo } = await setup(t);
        await storage.objects.write(repo, new Uint8Array([11, 22, 33]));
        await storage.refs.workspaceWrite(repo, 'undeployed', encodeBeast2For(WorkspaceRecordType)(none), null);

        const result = await repoGc(storage, repo, { minAge: 0 });

        assert.equal(result.deletedObjects, 1);
        assert.equal(result.retainedObjects, 0);
      });

      it('keeps every segment a collection dataset names', async (t) => {
        const { storage, repo } = await setup(t);
        const type = DictType(StringType, IntegerType);
        const rows = new Map<string, bigint>();
        for (let i = 0; i < 20_000; i++) rows.set(`k${String(i).padStart(7, '0')}`, BigInt(i));
        const zip = join(zipDir(t), 'gc-manifest.zip');
        await e3.export(e3.package('gc-manifest', '1.0.0', e3.input('rows', type, variant('value', rows))), zip);
        await packageImport(storage, repo, zip);

        const pkg = await packageRead(storage, repo, 'gc-manifest', '1.0.0');
        const ref = pkg.data.refs.get('inputs/rows');
        assert.ok(ref && ref.type === 'value');
        const hash = ref.type === 'value' ? ref.value.hash : '';
        const manifest = decodeCollectionManifest(await storage.objects.read(repo, hash));
        assert.ok(manifest.entries.length > 1, 'a 20k-row dict must hold more than one segment');

        const result = await repoGc(storage, repo, { minAge: 0 });
        assert.equal(result.deletedObjects, 0);

        // Every object the manifest names must still be readable, and the value
        // must still decode — a sweep that took a segment would show up here.
        await storage.objects.read(repo, manifest.header);
        for (const entry of manifest.entries) await storage.objects.read(repo, entry.hash);
        const whole = decodeBeast2For(type)(await readDatasetWhole(storage, repo, hash)) as Map<string, bigint>;
        assert.equal(whole.size, 20_000);
      });
    });

    describe('beside running work', () => {
      const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
      /** The window, the age gate out of the way, and the step's time. */
      const at = (now: number): GcStepOptions => ({ windowMs: HOUR, minAge: 0, now });

      it('deletes an object nothing names once it has stayed unreachable for the window, from the first sweep that saw it so', async (t) => {
        const { storage, repo } = await setup(t);
        const start = Date.now();
        const orphan = await storage.objects.write(repo, bytes('an object nothing names'));
        await pastWrites(storage, repo);

        const first = await gcBeside(storage, repo, at(start));
        assert.deepEqual([first.deletedObjects, first.skippedYoung], [0, 1], 'first seen unreachable: noted, not deleted');
        assert.equal((await scanned(storage, repo)).get(orphan)?.unreachableSince, start);

        const inside = await gcBeside(storage, repo, at(start + HOUR - 1));
        assert.deepEqual([inside.deletedObjects, inside.skippedYoung], [0, 1], 'unreachable for less than the window: kept');
        assert.ok(await storage.objects.exists(repo, orphan));

        const past = await gcBeside(storage, repo, at(start + HOUR));
        assert.deepEqual([past.deletedObjects, past.bytesFreed], [1, bytes('an object nothing names').length]);
        assert.equal(await storage.objects.exists(repo, orphan), false);
      });

      it('keeps what a write in flight stores before it roots it, and what it writes again', async (t) => {
        const { storage, repo } = await setup(t);
        const start = Date.now();
        const again = bytes('written long ago, and again by the write in flight');
        const old = await storage.objects.write(repo, again);
        await gcBeside(storage, repo, at(start));

        // A gc long past the window prunes the history and marks...
        const later = at(start + 2 * HOUR);
        let step = (await repoGcStep(storage, repo, null, later)).step;
        step = (await repoGcStep(storage, repo, step, later)).step;
        assert.equal(step?.type, 'sweep');
        // ...while a write in flight stores its objects, one of them one a
        // sweep saw unreachable long ago, and has not rooted them yet
        const fresh = await storage.objects.write(repo, bytes('written by the write in flight'));
        assert.equal(await storage.objects.write(repo, again), old);
        while (step !== null) step = (await repoGcStep(storage, repo, step, later)).step;
        for (const hash of [fresh, old]) assert.ok(await storage.objects.exists(repo, hash), `${hash} survives the sweep`);

        // The write roots them, and no gc after deletes them
        await storage.refs.packageWrite(repo, 'in-flight', '1.0.0', await storage.objects.write(repo, packageNaming([fresh, old])));
        const after = await gcBeside(storage, repo, at(start + 10 * HOUR));
        assert.equal(after.deletedObjects, 0);
        const notes = await scanned(storage, repo);
        for (const hash of [fresh, old]) assert.equal(notes.get(hash)?.unreachableSince, null, 'a mark that reaches it clears its note');
      });

      it('leaves an object whose delete races a re-reference, and deletes one nothing re-referenced', async (t) => {
        const { storage, repo } = await setup(t);
        const start = Date.now();
        const raced = await storage.objects.write(repo, bytes('re-referenced as it is deleted'));
        const unraced = await storage.objects.write(repo, bytes('re-referenced by nothing'));
        await pastWrites(storage, repo);
        await gcBeside(storage, repo, at(start));
        const notes = await scanned(storage, repo);
        assert.equal(notes.get(raced)?.unreachableSince, start);

        // Between the sweep's scan and its delete, a caller re-references it
        assert.deepEqual(await storage.objects.touch(repo, [raced]), [true]);
        assert.equal(await storage.repos.gcDeleteUnreachable(repo, raced, start), false, 'the delete is refused');
        assert.deepEqual(new Uint8Array(await storage.objects.read(repo, raced)), bytes('re-referenced as it is deleted'));
        assert.equal((await scanned(storage, repo)).get(raced)?.unreachableSince, null, 'the re-reference cleared its note');

        assert.equal(await storage.repos.gcDeleteUnreachable(repo, unraced, start + 1), false, 'a note that stands at another time');
        assert.equal(await storage.repos.gcDeleteUnreachable(repo, unraced, start), true);
        assert.equal(await storage.objects.exists(repo, unraced), false);
        assert.deepEqual(await storage.objects.touch(repo, [unraced]), [false], 'a touch after the delete finds nothing: its writer writes it again');
      });

      it('notes an object once, keeping the first sweep\'s time, and clears a note', async (t) => {
        const { storage, repo } = await setup(t);
        const start = Date.now();
        const hash = await storage.objects.write(repo, bytes('noted'));
        assert.deepEqual(await storage.repos.gcNoteUnreachable(repo, [hash], start), [start]);
        assert.deepEqual(await storage.repos.gcNoteUnreachable(repo, [hash], start + HOUR), [start], 'the first note stands');
        await storage.repos.gcClearUnreachable(repo, [hash]);
        assert.equal((await scanned(storage, repo)).get(hash)?.unreachableSince, null);
        assert.deepEqual(await storage.repos.gcNoteUnreachable(repo, [hash], start + HOUR), [start + HOUR]);
        await storage.objects.write(repo, bytes('noted'));
        assert.equal((await scanned(storage, repo)).get(hash)?.unreachableSince, null, 'a write clears it');
      });

      it('keeps a whole graph a caller re-references before it roots it, however long it was unreachable', async (t) => {
        const { storage, repo } = await setup(t);
        const start = Date.now();
        const type = DictType(StringType, IntegerType);
        const rows = new Map<string, bigint>();
        for (let i = 0; i < 20_000; i++) rows.set(`k${String(i).padStart(7, '0')}`, BigInt(i));
        const zip = join(zipDir(t), 'gc-retouch.zip');
        await e3.export(e3.package('gc-retouch', '1.0.0', e3.input('retouched', type, variant('value', rows))), zip);
        await packageImport(storage, repo, zip);
        const pkg = await packageRead(storage, repo, 'gc-retouch', '1.0.0');
        const ref = pkg.data.refs.get('inputs/retouched');
        const manifestHash = ref?.type === 'value' ? ref.value.hash : '';
        const manifest = decodeCollectionManifest(await storage.objects.read(repo, manifestHash));
        await packageRemove(storage, repo, 'gc-retouch', '1.0.0');
        await pastWrites(storage, repo);
        await gcBeside(storage, repo, at(start));

        // Long after, a caller about to root the collection by its hash
        // re-references it whole first, a level of its graph a batch at a time
        const objects = storage.objects;
        const touch = objects.touch.bind(objects);
        const batches: number[] = [];
        objects.touch = (r: string, hashes: readonly string[]) => {
          batches.push(hashes.length);
          return touch(r, hashes);
        };
        try {
          assert.equal(await touchReachable(storage, repo, [manifestHash]), true);
        } finally {
          objects.touch = touch;
        }
        assert.deepEqual(batches, [1, manifest.entries.length + 1], 'the manifest, then its header and segments in one batch');
        const result = await gcBeside(storage, repo, at(start + 2 * HOUR));
        for (const hash of [manifestHash, manifest.header, ...manifest.entries.map((entry) => entry.hash)]) {
          assert.ok(await storage.objects.exists(repo, hash), `${hash} survives`);
        }
        assert.ok(result.deletedObjects > 0, 'what it did not re-reference goes');
        assert.equal(await touchReachable(storage, repo, [computeHash(bytes('never written'))]), false);
      });

      it('keeps what a ref names while a caller replaces it with much the same, having re-referenced only what it adds', async (t) => {
        const { storage, repo } = await setup(t);
        const start = Date.now();
        const [shared, dropped, added] = await Promise.all(['in both', 'in the first', 'in the second'].map((text) => storage.objects.write(repo, bytes(text))));
        const now = await storage.objects.write(repo, packageNaming([shared!, dropped!]));
        const next = await storage.objects.write(repo, packageNaming([shared!, added!]));
        await storage.refs.packageWrite(repo, 'replaced', '1.0.0', now);
        await pastWrites(storage, repo);
        // What the caller adds is unreachable, and noted so, long before
        await gcBeside(storage, repo, at(start));
        assert.equal((await scanned(storage, repo)).get(added!)?.unreachableSince, start);

        const objects = storage.objects;
        const touch = objects.touch.bind(objects);
        const touched: string[] = [];
        objects.touch = (r: string, hashes: readonly string[]) => {
          touched.push(...hashes);
          return touch(r, hashes);
        };
        try {
          assert.equal(await touchReachable(storage, repo, [next], { held: [now] }), true);
        } finally {
          objects.touch = touch;
        }
        assert.deepEqual(touched, [next, added], 'and not what the ref names now');

        // A sweep between the re-reference and the caller's write, and one
        // once the ref names the next
        await gcBeside(storage, repo, at(start + 2 * HOUR));
        for (const hash of [now, next, shared!, dropped!, added!]) assert.ok(await storage.objects.exists(repo, hash), `${hash} survives until the ref moves`);
        await storage.refs.packageWrite(repo, 'replaced', '1.0.0', next);
        await gcBeside(storage, repo, at(start + 4 * HOUR));
        await gcBeside(storage, repo, at(start + 6 * HOUR));
        for (const hash of [next, shared!, added!]) assert.ok(await storage.objects.exists(repo, hash), `${hash} survives`);
        for (const hash of [now, dropped!]) assert.equal(await storage.objects.exists(repo, hash), false, 'what only the first named goes');
      });

      it('runs in steps a host keeps between invocations as beast2, and deletes its run when done', async (t) => {
        const { storage, repo } = await setup(t);
        const start = Date.now();
        await storage.objects.write(repo, bytes('kept between steps'));
        const encode = encodeBeast2For(GcStepType);
        const decode = decodeBeast2For(GcStepType);
        let step: GcStep | null = null;
        let run: string | null = null;
        const kinds: string[] = [];
        let result: GcResult;
        for (;;) {
          const next = await repoGcStep(storage, repo, step === null ? null : decode(encode(step)), at(start));
          result = next.result;
          if (next.step === null) break;
          kinds.push(next.step.type);
          run ??= next.step.value.run;
          step = next.step;
        }
        assert.equal(kinds[0], 'mark');
        assert.equal(kinds.at(-1), 'finish');
        assert.ok(kinds.includes('sweep'));
        assert.equal(result.skippedYoung, 1);
        assert.ok(run !== null && await storage.repos.gcRunRead(repo, run, 'roots') === null, 'the run is deleted');
      });

      it('spreads its mark over as many steps as the host bounds each to, reaching what one step reaches', async (t) => {
        const { storage, repo } = await setup(t);
        const start = Date.now();
        const rows = new Map<string, bigint>();
        for (let i = 0; i < 5_000; i++) rows.set(`k${String(i).padStart(6, '0')}`, BigInt(i));
        const zip = join(zipDir(t), 'gc-marking.zip');
        // The package is a visit of the mark, and so is each value it names: a
        // collection's manifest, which names its segments, and two more
        await e3.export(e3.package('gc-marking', '1.0.0',
          e3.input('marked', DictType(StringType, IntegerType), variant('value', rows)),
          e3.input('first', StringType, variant('value', 'the first value')),
          e3.input('second', StringType, variant('value', 'the second value')),
        ), zip);
        const imported = await packageImport(storage, repo, zip);
        const orphan = await storage.objects.write(repo, bytes('an object nothing names'));
        await pastWrites(storage, repo);

        // Bounded to no time at all, each mark step visits one object
        const bounded: GcStepOptions = { ...at(start), markMs: 0 };
        const kinds: string[] = [];
        let step: GcStep | null = null;
        let result: GcResult | null = null;
        for (;;) {
          const next = await repoGcStep(storage, repo, step, bounded);
          if (next.step === null) {
            result = next.result;
            break;
          }
          if (next.step.type === 'marking' && kinds.filter((kind) => kind === 'marking').length === 1) {
            // A step that fails is run again from the step it was given, and
            // reads the generation that step names, as the first try did
            const again = await repoGcStep(storage, repo, next.step, bounded);
            const retried = await repoGcStep(storage, repo, next.step, bounded);
            assert.deepEqual(encodeBeast2For(GcStepType)(retried.step!), encodeBeast2For(GcStepType)(again.step!));
          }
          kinds.push(next.step.type);
          step = next.step;
        }
        assert.ok(kinds.filter((kind) => kind === 'marking').length > 1, `steps: ${kinds.join(', ')}`);
        assert.ok(result !== null);
        assert.equal(result.retainedObjects, imported.objectCount, 'it reached every object the package names');
        const notes = await scanned(storage, repo);
        assert.equal(notes.get(orphan)?.unreachableSince, start, 'and noted what nothing names');
        assert.equal(notes.get(imported.packageHash)?.unreachableSince, null);
      });

      it('leaves unnoted what is written after its run began, which a later run notes', async (t) => {
        const { storage, repo } = await setup(t);
        const start = Date.now();
        // The run begins, pruning the history...
        let step = (await repoGcStep(storage, repo, null, at(start))).step;
        assert.ok(step !== null);
        await storePast(storage, repo, uuidv7Timestamp(step.value.run).getTime() + 1);
        // ...and an object is written, which its mark may never see rooted
        const late = await storage.objects.write(repo, bytes('written as the run marks'));
        while (step !== null) step = (await repoGcStep(storage, repo, step, at(start))).step;
        assert.equal((await scanned(storage, repo)).get(late)?.unreachableSince, null, 'the run left it unnoted');

        await pastWrites(storage, repo);
        await gcBeside(storage, repo, at(start + HOUR));
        assert.equal((await scanned(storage, repo)).get(late)?.unreachableSince, start + HOUR, 'a later run notes it');
      });

      it('keeps what an attempt still running reads, however long it has run', async (t) => {
        const { storage, repo } = await setup(t);
        const start = Date.now();
        const input = await storage.objects.write(repo, bytes('what a long run reads'));
        // A unit of a merge reads its parts; its `merge` tag names no object
        const executionId = idAt(start - 30 * DAY, 1);
        await storage.refs.executionWrite(repo, 'a'.repeat(64), inputsHash(['merge', input]), executionId, variant('running', {
          executionId, inputHashes: ['merge', input], startedAt: new Date(start - 30 * DAY), pid: 1n, pidStartTime: 1n, bootId: 'boot-id', unit: true,
        }));
        await gcBeside(storage, repo, at(start));
        assert.equal((await scanned(storage, repo)).get(input)?.unreachableSince, null, 'what it reads is reached, and not noted');
        await gcBeside(storage, repo, at(start + 2 * HOUR));
        assert.equal((await repoGc(storage, repo, { minAge: 0 })).deletedObjects, 0);
        assert.ok(await storage.objects.exists(repo, input));
      });

      it('reports what it would delete in a dry run, and deletes, prunes and notes nothing', async (t) => {
        const { storage, repo } = await setup(t);
        const start = Date.now();
        const noted = await storage.objects.write(repo, bytes('noted long ago'));
        await pastWrites(storage, repo);
        await gcBeside(storage, repo, at(start));
        const unnoted = await storage.objects.write(repo, bytes('never noted'));

        const dry = await gcBeside(storage, repo, { ...at(start + 2 * HOUR), dryRun: true });
        assert.deepEqual([dry.deletedObjects, dry.skippedYoung], [1, 1]);
        const notes = await scanned(storage, repo);
        assert.ok(await storage.objects.exists(repo, noted));
        assert.equal(notes.get(unnoted)?.unreachableSince, null, 'a dry run notes nothing');
      });

      it('runs beside a dataflow that holds its lock, holding nothing itself', async (t) => {
        const { storage, repo } = await setup(t);
        await storage.refs.workspaceWrite(repo, 'busy', encodeBeast2For(WorkspaceRecordType)(none), null);
        const lock = await storage.locks.acquire(repo, 'busy#dataflow', variant('dataflow', null));
        assert.ok(lock);
        try {
          const result = await repoGc(storage, repo, { minAge: 0, retention: { windowMs: HOUR } });
          assert.equal(result.deletedObjects, 0);
        } finally {
          await lock.release();
        }
      });

      it('refuses a retention window that is not a whole number of milliseconds greater than zero', async (t) => {
        const { storage, repo } = await setup(t);
        for (const windowMs of [0, -1, 1.5]) {
          await assert.rejects(repoGc(storage, repo, { retention: { windowMs } }), {
            name: 'RangeError', message: `gc: the retention window must be a whole number of milliseconds greater than zero, got ${windowMs}`,
          });
        }
      });

      it('refuses a prune step\'s bound, or a width, it cannot run by', async (t) => {
        const { storage, repo } = await setup(t);
        for (const pruneMs of [-1, 1.5]) {
          await assert.rejects(repoGcStep(storage, repo, null, { windowMs: HOUR, pruneMs }), {
            name: 'RangeError', message: `gc: pruneMs must be a whole number of zero or more, got ${pruneMs}`,
          });
        }
        for (const concurrency of [0, 1.5]) {
          await assert.rejects(repoGcStep(storage, repo, null, { windowMs: HOUR, concurrency }), {
            name: 'RangeError', message: `gc: concurrency must be a whole number greater than zero, got ${concurrency}`,
          });
        }
      });

      it('prunes the history in steps as short as the host bounds them to, deciding every identity before it deletes any', async (t) => {
        const { storage, repo } = await setup(t);
        const start = Date.now();
        const old = start - 30 * DAY;
        const split = 'b'.repeat(64);
        const success = (executionId: string, plan: string | null, unit: boolean) => variant('success', {
          executionId, inputHashes: [], outputHash: 'e'.repeat(64), startedAt: new Date(old), completedAt: new Date(old), peakBytes: none,
          plan: plan === null ? none : some(plan), unit,
        });
        // Two split tasks' successes a kept run used, each naming its pieces'
        // units in its plan: the first sorts before its units, which are
        // decided in later steps than its plan is read, and the second after
        // its own, decided in earlier steps
        const units: string[] = [];
        const used: DataflowRun['taskExecutions'] = new Map();
        for (const [n, inputs] of ['0'.repeat(64), 'f'.repeat(64)].entries()) {
          const pieces = [`${n}1`, `${n}2`].map((piece) => piece.padEnd(64, 'a'));
          const plan = await storage.objects.write(repo, encodeUnitPlan({
            kind: UNIT_PLAN_KIND, task: split, inputs, stage: variant('pieces', pieces.map((piece) => [piece])), previous: none, peakBytes: none,
          }));
          const succeeded = idAt(old, n);
          await storage.refs.executionWrite(repo, split, inputs, succeeded, success(succeeded, plan, false));
          used.set(`split${n}`, { executionId: succeeded, taskHash: split, inputsHash: inputs, cached: false, outputVersions: new Map(), executionCount: 1n });
          units.push(...pieces.map((piece) => inputsHash([piece])));
        }
        // Each unit's success, long ago; a unit no plan names; and a task's
        // success no run used
        const unkept = inputsHash(['9'.repeat(64)]);
        for (const [n, unit] of [...units, unkept].entries()) {
          const id = idAt(old, 10 + n);
          await storage.refs.executionWrite(repo, split, unit, id, success(id, null, true));
        }
        const [loose, looseInputs] = ['c'.repeat(64), '5'.repeat(64)];
        await storage.refs.executionWrite(repo, loose, looseInputs, idAt(old, 20), success(idAt(old, 20), null, false));
        // The kept run, the workspace's latest, and two before it, which go
        await storage.refs.workspaceWrite(repo, 'main', encodeBeast2For(WorkspaceRecordType)(none), null);
        for (const [runId, taskExecutions] of [[idAt(old, 28), new Map()], [idAt(old, 29), new Map()], [idAt(old, 30), used]] as const) {
          await storage.refs.dataflowRunWrite(repo, 'main', {
            runId, workspaceName: 'main', packageRef: 'history@1.0.0', startedAt: new Date(old), completedAt: none,
            status: variant('completed', {}), inputVersions: new Map(), outputVersions: none, taskExecutions,
            summary: { total: 2n, completed: 2n, cached: 0n, failed: 0n, skipped: 0n, reexecuted: 0n },
          });
        }
        const identities = units.length + 4;

        // What the prune reads and deletes, in order, and what each step reads
        // and deletes of the runs
        const refs = storage.refs;
        const calls: string[] = [];
        let [reads, runDeletes] = [0, 0];
        const [list, listAttempts, executionDelete, runDelete] = [refs.executionList, refs.executionListAttempts, refs.executionDelete, refs.dataflowRunDelete];
        refs.executionList = (r) => {
          calls.push('list');
          return list.call(refs, r);
        };
        refs.executionListAttempts = (r, task, inputs) => {
          calls.push('read');
          reads++;
          return listAttempts.call(refs, r, task, inputs);
        };
        refs.executionDelete = (r, task, inputs, id) => {
          calls.push('delete');
          return executionDelete.call(refs, r, task, inputs, id);
        };
        refs.dataflowRunDelete = (r, workspace, runId) => {
          runDeletes++;
          return runDelete.call(refs, r, workspace, runId);
        };
        const encode = encodeBeast2For(GcStepType);
        const decode = decodeBeast2For(GcStepType);
        const bounded: GcStepOptions = { ...at(start), keepRuns: 1, pruneMs: 0, concurrency: 1 };
        const kinds: string[] = [];
        let step: GcStep | null = null;
        let result: GcResult;
        try {
          for (;;) {
            assert.ok(kinds.length < 500, 'the run ends');
            [reads, runDeletes] = [0, 0];
            const next = await repoGcStep(storage, repo, step === null ? null : decode(encode(step)), bounded);
            assert.ok(reads <= 1 && runDeletes <= 1, `a step reads the attempts of a batch of identities, and deletes a batch of runs, here one: ${reads}, ${runDeletes}`);
            result = next.result;
            if (next.step === null) break;
            kinds.push(next.step.type);
            step = next.step;
          }
        } finally {
          refs.executionList = list;
          refs.executionListAttempts = listAttempts;
          refs.executionDelete = executionDelete;
          refs.dataflowRunDelete = runDelete;
        }

        assert.ok(kinds.filter((kind) => kind === 'trim').length > identities, `steps: ${kinds.join(', ')}`);
        assert.deepEqual(calls.filter((call) => call === 'list'), ['list'], 'the identities are listed once');
        assert.equal(calls.filter((call) => call === 'read').length, identities, 'and each one\'s attempts read once');
        assert.ok(calls.lastIndexOf('read') < calls.indexOf('delete'), 'every identity is decided before an attempt is deleted');
        assert.deepEqual([result.deletedExecutions, result.deletedRuns], [2, 2]);
        for (const unit of units) assert.equal((await storage.refs.executionListIds(repo, split, unit)).length, 1, `unit ${unit} is kept`);
        assert.deepEqual(await storage.refs.executionListIds(repo, split, unkept), []);
        assert.deepEqual(await storage.refs.executionListIds(repo, loose, looseInputs), []);
        assert.deepEqual(await storage.refs.dataflowRunList(repo, 'main'), [idAt(old, 30)]);
      });

      it('goes on with a step an earlier release kept, every case of which reads as itself', async (t) => {
        const { storage, repo } = await setup(t);
        const start = Date.now();
        await storage.objects.write(repo, bytes('swept by a run an earlier release began'));
        // The step as releases before the history's prune went in steps kept it
        const run = { run: StringType, dryRun: BooleanType, result: GcResultType };
        const EarlierStepType = VariantType({
          mark: StructType(run),
          marking: StructType({ ...run, generation: IntegerType }),
          sweep: StructType({ ...run, cursor: OptionType(StringType) }),
          finish: StructType(run),
        });
        const encodeEarlier = encodeBeast2For(EarlierStepType);
        const printEarlier = printFor(EarlierStepType);
        const decode = decodeBeast2For(GcStepType);
        const print = printFor(GcStepType);

        // A run begun as such a release began one: its history pruned, and
        // the roots it kept kept, the mark next
        const begun = (await repoGcStep(storage, repo, null, at(start))).step;
        assert.ok(begun?.type === 'mark', `the first step, unbounded, prunes everything: ${begun?.type}`);
        const fields = begun.value;
        for (const earlier of [
          variant('mark', fields),
          variant('marking', { ...fields, generation: 2n }),
          variant('sweep', { ...fields, cursor: some('a page') }),
          variant('finish', fields),
        ] as const) {
          assert.equal(print(decode(encodeEarlier(earlier))), printEarlier(earlier));
        }
        let step: GcStep | null = decode(encodeEarlier(variant('mark', fields)));
        let result: GcResult;
        do {
          const next = await repoGcStep(storage, repo, step, at(start));
          result = next.result;
          step = next.step;
        } while (step !== null);
        assert.equal(result.skippedYoung, 1, 'the run goes on to its end');
      });
    });

    describe('its roots', () => {
      it('finds none in an empty repository', async (t) => {
        const { storage, repo } = await setup(t);
        assert.equal((await collectAllRoots(storage.repos, repo)).size, 0);
      });

      it('finds the object a package ref names', async (t) => {
        const { storage, repo } = await setup(t);
        const hash = 'a'.repeat(64);
        await storage.refs.packageWrite(repo, 'test-pkg', '1.0.0', hash);
        assert.ok((await collectAllRoots(storage.repos, repo)).has(hash));
      });

      it('roots alignBarrier contentHash and pinnedOutputs hash only while a dataflow run is running', async (t) => {
        const { storage, repo } = await setup(t);
        const barrierHash = '1'.repeat(64);
        const pinnedHash = '2'.repeat(64);
        const doneBarrierHash = '3'.repeat(64);
        const donePinnedHash = '4'.repeat(64);
        const base = {
          release: E3_RELEASE, repo, startedAt: new Date(1_000), force: dataflowForce(false), filter: none,
          graph: none, graphHash: none, tasks: new Map(), executed: 0n, cached: 0n, failed: 0n, skipped: 0n,
          completedAt: none, error: none, versionVectors: new Map(), inputSnapshot: new Map(),
          taskOutputPaths: [], reexecuted: 0n, events: [], eventSeq: 0n, alignStalls: 2n, loadFeeds: new Map(),
        };
        await storage.runStates(repo).create({
          ...base, id: uuidv7(), workspace: 'active', status: 'running',
          alignBarrier: new Map([['.inputs.a', { vvHash: 'a'.repeat(64), contentHash: barrierHash }]]),
          pinnedOutputs: new Map([['.tasks.t.output', { hash: pinnedHash, versions: new Map([['.inputs.a', 'a'.repeat(64)]]) }]]),
        });
        await storage.runStates(repo).create({
          ...base, id: uuidv7(), workspace: 'finished', status: 'completed', completedAt: some(new Date(2_000)),
          alignBarrier: new Map([['.inputs.a', { vvHash: 'b'.repeat(64), contentHash: doneBarrierHash }]]),
          pinnedOutputs: new Map([['.tasks.t.output', { hash: donePinnedHash, versions: new Map([['.inputs.a', 'b'.repeat(64)]]) }]]),
        });

        const roots = await collectAllRoots(storage.repos, repo);
        assert.ok(roots.has(barrierHash), 'active alignBarrier contentHash is rooted');
        assert.ok(roots.has(pinnedHash), 'active pinnedOutputs hash is rooted');
        assert.ok(!roots.has(doneBarrierHash), 'completed run alignBarrier is not rooted');
        assert.ok(!roots.has(donePinnedHash), 'completed run pinnedOutputs is not rooted');
      });
    });
  });
}
