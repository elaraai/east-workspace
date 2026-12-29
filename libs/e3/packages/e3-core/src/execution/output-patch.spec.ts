/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A task whose output is its first input changed (`TaskOutputKindType`'s
 * `patch`, #2141): its contract suite (`contract/output-patch.ts`) on every stock
 * runner this machine has and in memory, and what it reads of the collection
 * there.
 *
 * And what is this machine's own: how an execution ends whose runner's process
 * and what it recorded say two things; and how its output is looked for.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { none, some, variant } from '@elaraai/east';
import { eastCBinary } from '@elaraai/east-c-cli/binary';
import type { TaskObject } from '@elaraai/e3-types';
import { outputPatchTests } from '../contract/index.js';
import {
  JobOpsType, JobsType, TotalsType, byText, edits, idOf, jobOf, patchedTask, raises, relayOf, storeJobs, totalsFold,
} from '../contract/output-patch.js';
import { DatasetSegments } from '../dataset-open.js';
import { executionReadLog, inputsHash } from '../executions.js';
import { gcObjectReaders, markReachable } from '../gc-graph.js';
import type { StorageBackend } from '../storage/interfaces.js';
import { LocalStorage } from '../storage/local/index.js';
import { createTempDir, createTestRepo, removeTempDir, removeTestRepo, stockRuntimesOnPath, watchObjects } from '../test-helpers.js';
import { datasetWrite } from '../trees.js';
import { InProcessUnitRunner } from '../verify/sim-runner.js';
import { isSplitTask } from './engine.js';
import type { TaskRunner } from './interfaces.js';
import { LocalTaskRunner } from './LocalTaskRunner.js';
import { touchOutput } from './output-patch.js';

const lazy = variant('lazy', null);
/** How a task names each stock runner. */
const RUNNERS = {
  'east-node': variant('east_node', { platforms: [], decode: lazy }),
  'east-c': variant('east_c', { platforms: [], decode: lazy }),
  'east-py': variant('east_py', { platforms: [], decode: lazy }),
} as const satisfies Record<string, TaskObject['runner']>;

/** The runners held to it, and how a task of each names it. */
const HELD: readonly (readonly [name: string, on: TaskObject['runner'], runnerOf: (repo: string) => TaskRunner])[] = [
  ...stockRuntimesOnPath().map((runtime) => [`on ${runtime}`, RUNNERS[runtime], (repo: string) => new LocalTaskRunner(repo)] as const),
  ['in memory', RUNNERS['east-c'], (repo) => new InProcessUnitRunner({ repo })],
];

for (const [name, on, runnerOf] of HELD) {
  describe(name, () => {
    outputPatchTests((t) => {
      const repo = createTestRepo();
      t.after(() => removeTestRepo(repo));
      return Promise.resolve({ runner: runnerOf(repo), storage: new LocalStorage(dirname(repo)), repo });
    }, on);
  });
}

describe('a task whose output is its first input changed, on this machine', () => {
  let repo: string;
  let tempDir: string;
  let storage: LocalStorage;
  let jobs: string;
  before(async () => {
    repo = createTestRepo();
    tempDir = createTempDir();
    storage = new LocalStorage(dirname(repo));
    jobs = await storeJobs(storage, repo);
  });
  after(() => {
    removeTestRepo(repo);
    removeTempDir(tempDir);
  });
  const jobOps = (entries: [string, unknown][]): Promise<string> => datasetWrite(storage, repo, byText(entries), JobOpsType);

  for (const [name, on, runnerOf] of HELD) {
    it(`reads of the collection only the segments its changes land in, and those beside them, and is stopped as it reads them, ${name}`, async () => {
      const { manifest } = await DatasetSegments.open(storage, repo, jobs);
      const segments = new Set(manifest.entries.map((entry) => entry.hash));
      const { hash } = await patchedTask(storage, repo, relayOf(JobsType, JobOpsType), null, on);
      const inputs = [jobs, await jobOps([[idOf(9_000), variant('delete', jobOf(9_000))]])];
      const runner = runnerOf(repo);

      const abort = new AbortController();
      const stopping = watchObjects(storage, (method, object) => { if (segments.has(object) && method !== 'touch') abort.abort(); });
      const stopped = await runner.execute(stopping, hash, inputs, { force: true, signal: abort.signal });
      assert.deepEqual([stopped.state, stopped.cancelled, stopped.exitCode], ['error', true, undefined], 'which is no refusal');

      const asked = new Set<string>();
      const watched = watchObjects(storage, (method, object) => { if (segments.has(object) && method !== 'touch') asked.add(object); });
      const result = await runner.execute(watched, hash, inputs, { force: true });
      assert.equal(result.state, 'success', result.error);
      assert.ok(asked.size >= 1 && asked.size <= 4 && segments.size > 8, `${asked.size} of ${segments.size} segments`);
    });
  }

  it('ends as its runner recorded it, whatever ended the process after, and is refused only where that is recorded', {
    skip: process.platform === 'win32' ? 'the runner is a shell script' : false,
  }, async () => {
    /** The local runner over an east-c that does the unit's work, or not, and then something else. */
    const scripted = (name: string, does: string): LocalTaskRunner => {
      const file = join(tempDir, name);
      writeFileSync(file, ['#!/bin/sh', does.replace('RUN', `${JSON.stringify(eastCBinary())} "$@"`), ''].join('\n'), { mode: 0o755 });
      return new LocalTaskRunner(repo, undefined, { env: { ...process.env, EAST_C_BINARY: file } });
    };
    const [killed, silent, says4] = [scripted('killed', 'RUN\nkill -9 $$'), scripted('silent', 'exit 4'), scripted('says-4', 'RUN\nexit 4')];
    const relay = relayOf(JobsType, JobOpsType);
    const good = await jobOps(edits(70));
    const bad = await jobOps([[idOf(3), variant('insert', jobOf(3))]]);
    const run = async (runner: LocalTaskRunner, program: Uint8Array, operations: string) => {
      const { hash } = await patchedTask(storage, repo, program);
      const inputs = [jobs, operations];
      const result = await runner.execute(storage, hash, inputs, { force: true });
      const record = await storage.refs.executionGet(repo, hash, inputsHash(inputs), result.executionId);
      const { data } = await executionReadLog(storage, repo, hash, inputsHash(inputs), result.executionId, 'stderr');
      return { result, record, log: data };
    };

    const done = await run(killed, relay, good);
    assert.equal(done.result.state, 'success', done.result.error);

    // What it recorded is why it failed, and by it the code
    for (const [program, operations, code, why] of [
      [relay, bad, 4, /Conflict: job 0: Cannot insert key "j-000003" - key already exists/],
      [raises(), good, 1, /Error: the job is locked/],
    ] as const) {
      const { result, record, log } = await run(killed, program, operations);
      assert.deepEqual([result.state, result.exitCode], ['failed', code]);
      assert.match(result.error ?? '', why);
      assert.ok(record?.type === 'failed');
      assert.equal(record.value.exitCode, BigInt(code));
      assert.match(log, /e3: runner killed by SIGKILL, once it had recorded how its unit ended: /);
    }

    // And nothing says the collection refused it but that
    for (const [name, runner, operations] of [['nothing recorded', silent, bad], ['recorded ok', says4, good]] as const) {
      const { result, record } = await run(runner, relay, operations);
      assert.deepEqual([result.state, result.exitCode], ['error', undefined], name);
      assert.equal(result.error, 'the runner exited 4 without recording that its unit was refused', name);
      assert.equal(record?.type, 'error', name);
    }
  });

  it('is looked for by what it adds to its first input, and one object of that gone is found', async () => {
    const { hash, task } = await patchedTask(storage, repo, relayOf(JobsType, JobOpsType));
    const inputHashes = [jobs, await jobOps(edits(50))];
    const { outputHash } = await new LocalTaskRunner(repo).execute(storage, hash, inputHashes);
    const entriesOf = async (of: string): Promise<string[]> => (await DatasetSegments.open(storage, repo, of)).manifest.entries.map((entry) => entry.hash);
    const held = new Set(await entriesOf(jobs));
    const made = (await entriesOf(outputHash!)).filter((entry) => !held.has(entry));
    assert.ok(made.length >= 1 && made.length <= 6 && held.size > 8, `${made.length} of ${held.size} segments are its own`);

    const touched: string[] = [];
    const objects = Object.create(storage.objects, {
      touch: { value: (at: string, hashes: string[]) => { touched.push(...hashes); return storage.objects.touch(at, hashes); } },
    }) as StorageBackend['objects'];
    const watched = Object.create(storage, { objects: { value: objects } }) as StorageBackend;
    assert.equal(await touchOutput(watched, repo, { task, inputHashes }, outputHash!), true);
    assert.deepEqual(touched.sort(), [outputHash!, ...made].sort());

    // One that is not of the collection's own, whichever it is
    for (const gone of [outputHash!, ...made]) {
      const lost = Object.create(storage, {
        objects: { value: Object.create(storage.objects, { touch: { value: async (at: string, hashes: string[]) => (await storage.objects.touch(at, hashes)).map((there, i) => there && hashes[i] !== gone) } }) as StorageBackend['objects'] },
      }) as StorageBackend;
      assert.equal(await touchOutput(lost, repo, { task, inputHashes }, outputHash!), false, gone);
    }

    // A task that makes its output anew is looked for whole
    touched.length = 0;
    const anew: TaskObject = { ...task, output: { path: [], kind: variant('dict', { merge: none }) } };
    assert.equal(await touchOutput(watched, repo, { task: anew, inputHashes }, outputHash!), true);
    assert.ok(touched.length > held.size);
  });

  it('keeps its fold, as its task does its program, and runs as one unit whatever its inputs are cut by', async () => {
    const { hash, task } = await patchedTask(storage, repo, relayOf(TotalsType, TotalsType), totalsFold());
    const kept = await markReachable(gcObjectReaders(storage, repo).readObject, new Set([hash]));
    assert.ok(task.output.kind.type === 'patch' && task.output.kind.value.fold.type === 'some' && task.body.type === 'east');
    assert.ok(kept.has(task.output.kind.value.fold.value) && kept.has(task.body.value.program));

    const cut = task.inputs.map((input) => ({ ...input, partition: some(variant('cut', { by: [] })) }));
    assert.equal(isSplitTask({ ...task, inputs: cut }), false);
    assert.equal(isSplitTask({ ...task, inputs: cut, output: { path: [], kind: variant('dict', { merge: none }) } }), true);
  });
});
