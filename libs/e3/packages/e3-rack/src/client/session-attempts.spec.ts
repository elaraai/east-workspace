/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A rack attempt's records as the session writes them: the line its log is
 * given of where its time went on its rack (#1723) follows its outcome, and
 * is best effort, so a log store that fails to take it loses no outcome, and
 * a completion retried after its record appends nothing twice. And what a
 * session looks for of an output before it records one (#2141).
 */

import { it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DictType, IntegerType, SortedMap, StringType, compareFor, encodeBeast2For, none, variant } from '@elaraai/east';
import { LocalStorage, datasetWrite, inputsHash, openDatasetObject, processOwner, repoInit, uuidv7, type StorageBackend } from '@elaraai/e3-core';
import type { RackLeaseRecord } from '../lease/lease-store.js';
import type { RackLeasePhases } from '../protocol/task-envelope.js';
import { leasedTask } from '../testing/leased-task.js';
import { sessionAttempts } from './session-attempts.js';

const PHASES: RackLeasePhases = { marks: { 'admitted': 0, 'booted': 3_000, 'runner-started': 3_200, 'runner-ended': 22_200 } };

it('records an attempt\'s outcome before the line of where its time went, which is best effort and written once', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'e3sa-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const repo = join(home, 'repo'); assert(repoInit(repo).success);
  const storage = new LocalStorage();
  const owner = await processOwner();
  const attempts = sessionAttempts(storage, repo, () => owner);
  const outputHash = await storage.objects.write(repo, encodeBeast2For(IntegerType)(4n));
  const taskHash = await storage.objects.write(repo, leasedTask());
  const lease = (input: string): RackLeaseRecord => ({ leaseId: uuidv7(), repo: 'r-repo', workspace: 'dev', taskHash, inputsHash: input.repeat(64),
    tier: 'node', status: 'claimed', claimedBy: 'rack-a', createdAtMs: 1_000, claimedAtMs: 13_000, attempt: { executionId: uuidv7(), startedAtMs: 13_000 },
    event: { version: 2, taskName: 'length', workspace: 'dev', closure: { hashes: [] },
      runnerEvent: { mode: 'task', repo: 'r-repo', taskHash, inputHashes: [], launchId: uuidv7(), timeoutMs: 30_000 } } });
  const success = { taskName: 'length', status: 'success' as const, outputHash, phases: PHASES };
  const lines = async (record: RackLeaseRecord) =>
    (await storage.logs.read(repo, record.taskHash, record.inputsHash, record.attempt!.executionId, 'stderr')).data.split('\n').filter((line) => line.startsWith('e3: on its rack: '));

  // A log store that takes no line of the rack's: the outcome is recorded all the same
  const append = storage.logs.append.bind(storage.logs);
  let refuse = true;
  storage.logs.append = (repoPath, task, inputs, id, stream, data) =>
    refuse && data.startsWith('e3: on its rack: ') ? Promise.reject(new Error('the log store is full')) : append(repoPath, task, inputs, id, stream, data);
  const lost = lease('b');
  await attempts.running(lost, 'boot');
  await attempts.outcome(lost, success);
  assert.equal((await storage.refs.executionGet(repo, lost.taskHash, lost.inputsHash, lost.attempt!.executionId))?.type, 'success', 'the outcome stands');
  assert.deepEqual(await lines(lost), []);

  // A store that takes it: once, after the outcome, and not again for a completion retried
  refuse = false;
  const kept = lease('c');
  await attempts.running(kept, 'boot');
  await attempts.outcome(kept, success);
  await attempts.outcome(kept, success);
  assert.equal((await storage.refs.executionGet(repo, kept.taskHash, kept.inputsHash, kept.attempt!.executionId))?.type, 'success');
  assert.deepEqual(await lines(kept), ['e3: on its rack: granted +12 s · booted 3 s · ran 19 s'], 'its grant by the hub\'s clock, from the lease\'s creation to its claim');
});

it('looks for what a task changed of its first input, and for the whole of an output made anew', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'e3sa-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const repo = join(home, 'repo'); assert(repoInit(repo).success);
  const local = new LocalStorage();
  let looked: string[] = [];
  const objects = Object.create(local.objects, {
    touch: { value: (at: string, hashes: string[]) => { looked.push(...hashes); return local.objects.touch(at, hashes); } },
  }) as StorageBackend['objects'];
  const storage = Object.create(local, { objects: { value: objects } }) as StorageBackend;
  const owner = await processOwner();
  const attempts = sessionAttempts(storage, repo, () => owner);

  const RowsType = DictType(StringType, IntegerType);
  const rows = new SortedMap(Array.from({ length: 20_000 }, (_, i) => [String(i).padStart(6, '0'), BigInt(i)] as const), compareFor(StringType));
  const base = await datasetWrite(local, repo, rows, RowsType);
  rows.set('010000', 0n);
  const outputHash = await datasetWrite(local, repo, rows, RowsType);
  const objectsOf = async (hash: string): Promise<string[]> => {
    const { manifest } = await openDatasetObject(local, repo, hash); assert(manifest);
    return [hash, manifest.header, ...manifest.entries.map((entry) => entry.hash)];
  };
  const whole = await objectsOf(outputHash);
  const given = new Set(await objectsOf(base));
  const made = whole.filter((hash) => !given.has(hash));
  assert(made.length < whole.length, 'most of it is the input\'s own');

  for (const [kind, expected] of [[variant('patch', { fold: none }), made], [variant('dict', { merge: none }), whole]] as const) {
    const taskHash = await local.objects.write(repo, leasedTask(kind));
    const lease: RackLeaseRecord = { leaseId: uuidv7(), repo: 'r-repo', workspace: 'dev', taskHash, inputsHash: inputsHash([base]),
      tier: 'c', status: 'claimed', claimedBy: 'rack-a', createdAtMs: 1_000, claimedAtMs: 13_000, attempt: { executionId: uuidv7(), startedAtMs: 13_000 },
      event: { version: 2, taskName: 'rows', workspace: 'dev', closure: { hashes: [] },
        runnerEvent: { mode: 'task', repo: 'r-repo', taskHash, inputHashes: [base], launchId: uuidv7(), timeoutMs: 30_000 } } };
    await attempts.running(lease, 'boot');
    looked = [];
    assert.equal(await attempts.verifyOutput(lease, outputHash), true);
    assert.deepEqual([...new Set(looked)].sort(), [...expected].sort());
    looked = [];
    await attempts.outcome(lease, { taskName: 'rows', status: 'success', outputHash });
    assert.deepEqual([...new Set(looked)].sort(), [...expected].sort());
    assert.equal((await storage.refs.executionGet(repo, taskHash, lease.inputsHash, lease.attempt!.executionId))?.type, 'success');
    // One that is not in the store at all is no output of either
    assert.equal(await attempts.verifyOutput(lease, 'b'.repeat(64)), false);
  }
});
