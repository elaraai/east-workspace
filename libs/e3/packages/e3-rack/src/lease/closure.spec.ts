/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { afterEach, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ArrayType, East, IntegerType, encodeBeast2For, encodeCollectionManifest, none, some, variant } from '@elaraai/east';
import e3 from '@elaraai/e3';
import { TASK_OBJECT_KIND, TaskObjectType, decodeTaskObject, type TaskObject } from '@elaraai/e3-types';
import { LocalStorage, datasetWrite, openDatasetObject, packageImport, packageRead, repoInit } from '@elaraai/e3-core';
import { callClosure, closureHashes, mutationClosure, recordClosure, taskClosure } from './closure.js';

const homes: string[] = [];
afterEach(async () => { for (const home of homes.splice(0)) await rm(home, { recursive: true, force: true }); });

it('includes every descendant of a nested collection manifest and records large closures', async () => {
  const repo = await mkdtemp(join(tmpdir(), 'e3-closure-')); homes.push(repo);
  assert(repoInit(repo).success);
  const storage = new LocalStorage();
  const leaf = await datasetWrite(storage, repo, [1n, 2n], ArrayType(IntegerType));
  const opened = await openDatasetObject(storage, repo, leaf); assert(opened.manifest);
  const root = await storage.objects.write(repo, encodeCollectionManifest({ ...opened.manifest, level: 1n,
    entries: [{ hash: leaf, count: 2n, bytes: BigInt((await storage.objects.stat(repo, leaf)).size), fence: new Uint8Array() }] }));
  const parts = new Set<string>();
  const hashes = await callClosure(storage, repo, [{ dataset: root }], undefined, parts);
  assert.deepEqual(hashes, [...new Set([root, leaf, opened.manifest.header, ...opened.manifest.entries.map((entry) => entry.hash)])].sort());
  assert.deepEqual([...parts], opened.manifest.entries.map((entry) => entry.hash));
  const large = Array.from({ length: 513 }, (_, n) => n.toString(16).padStart(64, '0'));
  const closure = await recordClosure(storage, repo, large); assert('object' in closure);
  assert.deepEqual(await closureHashes(closure, (hash) => storage.objects.read(repo, hash)), [closure.object, ...large]);
});

it('admits every function that runs before a program, with its merge', async () => {
  const repo = await mkdtemp(join(tmpdir(), 'e3-closure-')); homes.push(repo);
  assert(repoInit(repo).success);
  const storage = new LocalStorage();
  const [first, merge, second, program, folds] = ['1', '2', '3', '4', '5'].map((digit) => digit.repeat(64)) as [string, string, string, string, string];
  const before = [{ program: first, merge: some(merge) }, { program: second, merge: none }];
  const task: TaskObject = {
    kind: TASK_OBJECT_KIND, body: variant('east', { program, before }), runner: variant('east_c', { platforms: [], decode: variant('lazy', null) }),
    inputs: [], output: { path: [], kind: variant('dict', { merge: some(folds) }) }, role: variant('data', null), environment: none,
  };
  const taskHash = await storage.objects.write(repo, encodeBeast2For(TaskObjectType)(task));
  assert.deepEqual(await taskClosure(storage, repo, taskHash, task, []), [taskHash, program, first, merge, second, folds].sort());
});

it('admits what a task that changes its first input folds with, and every object that input is', async () => {
  const repo = await mkdtemp(join(tmpdir(), 'e3-closure-')); homes.push(repo);
  assert(repoInit(repo).success);
  const storage = new LocalStorage();
  const base = await datasetWrite(storage, repo, [1n, 2n], ArrayType(IntegerType));
  const { manifest } = await openDatasetObject(storage, repo, base); assert(manifest);
  const [program, folds] = ['1', '2'].map((digit) => digit.repeat(64)) as [string, string];
  for (const fold of [none, some(folds)]) {
    const task: TaskObject = {
      kind: TASK_OBJECT_KIND, body: variant('east', { program, before: [] }), runner: variant('east_c', { platforms: [], decode: variant('lazy', null) }),
      inputs: [], output: { path: [], kind: variant('patch', { fold }) }, role: variant('data', null), environment: none,
    };
    const taskHash = await storage.objects.write(repo, encodeBeast2For(TaskObjectType)(task));
    assert.deepEqual(await taskClosure(storage, repo, taskHash, task, [base]),
      [taskHash, program, base, manifest.header, ...manifest.entries.map((entry) => entry.hash), ...(fold.type === 'some' ? [folds] : [])].sort());
  }
});

it('admits of a mutation\'s launch its program\'s objects and, whole, the collections its delta may change, and no other source\'s', async () => {
  const repo = await mkdtemp(join(tmpdir(), 'e3-closure-')); homes.push(repo);
  assert(repoInit(repo).success);
  const storage = new LocalStorage();
  const NumbersType = ArrayType(IntegerType);
  const zip = join(repo, 'program.zip');
  const numbers = e3.input('numbers', NumbersType);
  await e3.export(e3.package('program', '1.0.0', e3.task('size', [numbers], East.function([NumbersType], IntegerType, (_$, value) => value.size()))), zip);
  await packageImport(storage, repo, zip);
  const taskHash = (await packageRead(storage, repo, 'program', '1.0.0')).tasks.get('size')!;
  const task = decodeTaskObject(await storage.objects.read(repo, taskHash));

  /** A collection of its own, of several segments, and every object it is. */
  let made = 0n;
  const collection = async (): Promise<{ hash: string; objects: string[]; segments: string[] }> => {
    const from = made++ * 1_000_000n;
    const hash = await datasetWrite(storage, repo, Array.from({ length: 20_000 }, (_, i) => from + BigInt(i)), NumbersType);
    const { manifest } = await openDatasetObject(storage, repo, hash); assert(manifest);
    const segments = manifest.entries.map((entry) => entry.hash);
    assert(segments.length > 1, 'it has several segments');
    return { hash, objects: [hash, manifest.header, ...segments], segments };
  };
  const input = await collection();
  const program = await taskClosure(storage, repo, taskHash, task, [input.hash]);
  const admits = async (
    targets: Parameters<typeof mutationClosure>[3]['targets'], of: ReadonlyArray<Awaited<ReturnType<typeof collection>>>, indexes: readonly string[] = [],
  ): Promise<void> => {
    const parts = new Set<string>();
    assert.deepEqual(await mutationClosure(storage, repo, task, { taskHash, inputHashes: [input.hash], targets }, parts),
      [...new Set([...program, ...indexes, ...of.flatMap(({ objects }) => objects)])].sort());
    assert.deepEqual([...parts].sort(), [input, ...of].flatMap(({ segments }) => segments).sort(), 'its parts are every segment it may read');
  };

  const primary = await collection();
  const index = await collection();
  await admits({
    kind: 'plain',
    targets: new Map([['primary', primary.hash], ['by_press', index.hash]]),
    indexes: new Map([['by_press', 'a'.repeat(64)]]),
  }, [primary, index], ['a'.repeat(64)]);

  // The external source's collections are no write's to change: none is admitted
  const external = await collection();
  const externalIndex = await collection();
  const merged = await collection();
  await admits({
    kind: 'composite',
    state: {
      sources: new Map([['erp', external.hash], ['own', primary.hash]]),
      indexes: new Map([
        ['by_press', { index: 'a'.repeat(64), sources: new Map([['erp', externalIndex.hash], ['own', index.hash]]), merged: none }],
        ['press_load', { index: 'b'.repeat(64), sources: new Map([['erp', externalIndex.hash], ['own', index.hash]]), merged: some(merged.hash) }],
      ]),
    },
    allowed: new Set(['own']),
  }, [primary, index, merged], ['a'.repeat(64), 'b'.repeat(64)]);
});
