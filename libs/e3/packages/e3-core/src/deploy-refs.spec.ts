/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A workspace's refs as a deploy reads and writes them (`deploy-refs.ts`): each
 * is written, or removed, only over what the deploy read there or last wrote,
 * and one it has not read is not written at all. What a deploy does with them
 * beside another writer is its contract (`contract/deploy-beside-writers.ts`),
 * which every backend runs.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { variant } from '@elaraai/east';
import type { DatasetRef } from '@elaraai/e3-types';
import { DeployRefs } from './deploy-refs.js';
import { DatasetRefConflictError, WorkspaceConflictError } from './errors.js';
import { InMemoryStorage } from './storage/in-memory/InMemoryStorage.js';

const REPO = 'repo';
const WS = 'main';
const PATH = 'records/jobs';

/** A ref to a stand-in for a stored object. */
const ref = (digit: string): DatasetRef => variant('value', { hash: digit.repeat(64), versions: new Map() });

/** A repository, and the refs a deploy read of it. */
async function reading(held: DatasetRef | null): Promise<{ storage: InMemoryStorage; refs: DeployRefs }> {
  const storage = new InMemoryStorage();
  await storage.repos.create(REPO);
  if (held !== null) await storage.datasets.write(REPO, WS, PATH, held);
  return { storage, refs: await DeployRefs.read(storage, REPO, WS, [PATH, PATH]) };
}

describe('the refs of a deploy', () => {
  it('are what it read, and then what it wrote, each written over the one before', async () => {
    const { storage, refs } = await reading(ref('a'));
    assert.deepEqual(refs.at(PATH), ref('a'));
    for (const next of [ref('b'), ref('b'), variant('unassigned', null), ref('c')]) {
      await refs.write(PATH, next);
      assert.deepEqual(refs.at(PATH), next);
      assert.deepEqual(await storage.datasets.read(REPO, WS, PATH), next);
    }
    await refs.remove(PATH);
    assert.equal(refs.at(PATH), null);
    assert.equal(await storage.datasets.read(REPO, WS, PATH), null);
    await refs.remove(PATH);
    await refs.write(PATH, ref('d'));
    assert.deepEqual(await storage.datasets.read(REPO, WS, PATH), ref('d'), 'and there is one again');
  });

  for (const [name, held] of [['one it read', ref('a')], ['none', null]] as const) {
    it(`are not written over another writer's, where it had read ${name}`, async () => {
      const { storage, refs } = await reading(held);
      await storage.datasets.write(REPO, WS, PATH, ref('f'));
      await assert.rejects(refs.write(PATH, ref('b')), (err: unknown) => {
        assert.ok(err instanceof WorkspaceConflictError);
        assert.equal(err.message, `the deploy of '${WS}' stopped part way: '${PATH}' was changed by another writer, and that change was not written over. Deploy again.`);
        assert.ok(err.cause instanceof DatasetRefConflictError, 'the store\'s own refusal is its cause');
        return true;
      });
      await refs.remove(PATH);
      assert.deepEqual(await storage.datasets.read(REPO, WS, PATH), ref('f'), 'nor removed');
    });
  }

  it('fail as the store fails, where that is no conflict', async () => {
    const { storage, refs } = await reading(ref('a'));
    const failure = new Error('the ref store is throttling');
    storage.datasets.writeIf = () => Promise.reject(failure);
    storage.datasets.remove = () => Promise.reject(failure);
    await assert.rejects(refs.write(PATH, ref('b')), failure);
    await assert.rejects(refs.remove(PATH), failure);

    // A file that could not be replaced, which the local store calls a
    // conflict, for the callers that read again and retry
    const fault = Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
    const conflict = Object.assign(new DatasetRefConflictError(WS, PATH, '1', '1'), { cause: fault });
    storage.datasets.writeIf = () => Promise.reject(conflict);
    storage.datasets.remove = () => Promise.reject(conflict);
    await assert.rejects(refs.write(PATH, ref('b')), fault);
    await assert.rejects(refs.remove(PATH), fault);
  });

  it('are not read where one does not read, which the failure names', async () => {
    const { storage } = await reading(ref('a'));
    storage.datasets.readVersioned = () => Promise.reject(new Error('Data too short for Beast2 format: 3 bytes'));
    await assert.rejects(DeployRefs.read(storage, REPO, WS, [PATH]), {
      message: `the deploy of '${WS}' cannot read what '${PATH}' holds: Data too short for Beast2 format: 3 bytes`,
    });
  });

  it('are none it has not read: such a one is neither told, written nor removed', async () => {
    const { storage, refs } = await reading(ref('a'));
    const other = 'inputs/note';
    await storage.datasets.write(REPO, WS, other, ref('e'));
    assert.ok(refs.has(PATH) && !refs.has(other));
    const unread = new Error(`the deploy of '${WS}' decides '${other}' without having read what it holds`);
    assert.throws(() => refs.at(other), unread);
    await assert.rejects(refs.write(other, ref('b')), unread);
    await assert.rejects(refs.remove(other), unread);
    assert.deepEqual(await storage.datasets.read(REPO, WS, other), ref('e'));
  });
});
