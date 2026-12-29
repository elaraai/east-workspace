/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The dataset ref store's contract: what any backend's per-dataset refs do,
 * the compare-and-swap reactive dataflow relies on among it.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { equalFor, variant } from '@elaraai/east';
import { DatasetRefType, type DatasetRef } from '@elaraai/e3-types';
import { DatasetRefConflictError } from '../errors.js';
import type { StorageBackend } from '../storage/interfaces.js';
import { MALFORMED_NAMES, nameRefusal } from './malformed.js';
import type { BackendSetup } from './setup.js';

const HASH = 'c'.repeat(64);
const OTHER_HASH = 'd'.repeat(64);
const SALES = 'inputs/sales';

/**
 * Removes a dataset's ref as it stands, as a writer that has just read it
 * does.
 *
 * @param storage - The backend
 * @param repo - Repository identifier
 * @param ws - Workspace name
 * @param path - The dataset's path, which has a ref
 */
export async function removeAsRead(storage: StorageBackend, repo: string, ws: string, path: string): Promise<void> {
  const read = await storage.datasets.readVersioned(repo, ws, path);
  assert.ok(read !== null, `${path} has a ref`);
  await storage.datasets.remove(repo, ws, path, read.revision);
}

/**
 * Registers the dataset ref store's contract suite over a backend.
 *
 * @param setup - Makes a fresh backend and a repository in it for each test
 */
export function datasetRefStoreTests(setup: BackendSetup): void {
  describe('the dataset ref store', () => {
    it('keeps a dataset\'s ref by its path, lists a workspace\'s, and removes them', async (t) => {
      const { storage, repo } = await setup(t);
      assert.equal(await storage.datasets.read(repo, 'ws', SALES), null);
      const sales: DatasetRef = variant('value', { hash: HASH, versions: new Map([[SALES, HASH]]) });
      await storage.datasets.write(repo, 'ws', SALES, sales);
      await storage.datasets.write(repo, 'ws', 'tasks/etl/output', variant('null', { versions: new Map([[SALES, HASH]]) }));
      await storage.datasets.write(repo, 'other', SALES, variant('unassigned', null));

      const read = await storage.datasets.read(repo, 'ws', SALES);
      assert.ok(read !== null && equalFor(DatasetRefType)(read, sales));
      assert.deepEqual((await storage.datasets.list(repo, 'ws')).sort(), [SALES, 'tasks/etl/output']);

      await removeAsRead(storage, repo, 'ws', SALES);
      assert.equal(await storage.datasets.read(repo, 'ws', SALES), null);
      await storage.datasets.removeAll(repo, 'ws');
      assert.deepEqual(await storage.datasets.list(repo, 'ws'), []);
      assert.deepEqual(await storage.datasets.list(repo, 'other'), [SALES], 'another workspace\'s are its own');
    });

    it('reads every ref of a workspace at once, each by its path, and none of another workspace\'s', async (t) => {
      const { storage, repo } = await setup(t);
      assert.equal((await storage.datasets.readAll(repo, 'ws')).size, 0, 'a workspace with no refs has none');
      const written = new Map<string, DatasetRef>([
        [SALES, variant('value', { hash: HASH, versions: new Map([[SALES, HASH]]) })],
        ['tasks/etl/output', variant('null', { versions: new Map([[SALES, HASH]]) })],
        ['inputs/nested/deep', variant('unassigned', null)],
      ]);
      for (const [path, ref] of written) await storage.datasets.write(repo, 'ws', path, ref);
      await storage.datasets.write(repo, 'other', 'inputs/elsewhere', variant('value', { hash: OTHER_HASH, versions: new Map() }));

      const all = await storage.datasets.readAll(repo, 'ws');
      assert.deepEqual([...all.keys()].sort(), [...written.keys()].sort());
      const equal = equalFor(DatasetRefType);
      for (const [path, ref] of written) assert.ok(equal(all.get(path)!, ref), `${path} reads as it was written`);

      await removeAsRead(storage, repo, 'ws', SALES);
      assert.deepEqual([...(await storage.datasets.readAll(repo, 'ws')).keys()].sort(), ['inputs/nested/deep', 'tasks/etl/output'],
        'a removed ref goes');
    });

    it('reads the refs at the paths named at once, each by its path, a path with no ref left out and one named twice read once', async (t) => {
      const { storage, repo } = await setup(t);
      assert.equal((await storage.datasets.readMany(repo, 'ws', [SALES])).size, 0, 'a workspace with no refs has none');
      const sales: DatasetRef = variant('value', { hash: HASH, versions: new Map([[SALES, HASH]]) });
      const deep: DatasetRef = variant('unassigned', null);
      await storage.datasets.write(repo, 'ws', SALES, sales);
      await storage.datasets.write(repo, 'ws', 'inputs/nested/deep', deep);
      await storage.datasets.write(repo, 'ws', 'tasks/etl/output', variant('null', { versions: new Map() }));
      await storage.datasets.write(repo, 'other', SALES, variant('value', { hash: OTHER_HASH, versions: new Map() }));

      const read = await storage.datasets.readMany(repo, 'ws', [SALES, 'inputs/none', 'inputs/nested/deep', SALES]);
      assert.deepEqual([...read.keys()].sort(), ['inputs/nested/deep', SALES]);
      const equal = equalFor(DatasetRefType);
      assert.ok(equal(read.get(SALES)!, sales), 'the workspace\'s own, not another\'s');
      assert.ok(equal(read.get('inputs/nested/deep')!, deep));
      assert.equal((await storage.datasets.readMany(repo, 'ws', [])).size, 0, 'none asked, none read');
    });

    it('writes a ref over only the revision it was read at, each write minting a revision of its own', async (t) => {
      const { storage, repo } = await setup(t);
      const first: DatasetRef = variant('value', { hash: HASH, versions: new Map([[SALES, HASH]]) });
      const second: DatasetRef = variant('value', { hash: OTHER_HASH, versions: new Map([[SALES, OTHER_HASH]]) });
      const equal = equalFor(DatasetRefType);
      const created = await storage.datasets.writeIf(repo, 'ws', SALES, first, null);
      await assert.rejects(storage.datasets.writeIf(repo, 'ws', SALES, second, null), DatasetRefConflictError,
        'a write expecting no ref finds one');
      const versioned = await storage.datasets.readVersioned(repo, 'ws', SALES);
      assert.equal(versioned?.revision, created.revision);
      assert.ok(versioned !== null && equal(versioned.ref, first));

      // The same ref written again is another revision, so no writer holding
      // the earlier one takes it for unchanged.
      const again = await storage.datasets.writeIf(repo, 'ws', SALES, first, created.revision);
      assert.notEqual(again.revision, created.revision);
      await assert.rejects(storage.datasets.writeIf(repo, 'ws', SALES, second, created.revision), DatasetRefConflictError);
      const kept = await storage.datasets.read(repo, 'ws', SALES);
      assert.ok(kept !== null && equal(kept, first), 'a refused write leaves the ref as it was');

      // An unconditional write moves the revision on too, each to one of its
      // own, however alike the refs it writes.
      await storage.datasets.write(repo, 'ws', SALES, second);
      await assert.rejects(storage.datasets.writeIf(repo, 'ws', SALES, first, again.revision), DatasetRefConflictError);
      const unconditional = await storage.datasets.readVersioned(repo, 'ws', SALES);
      assert.ok(unconditional !== null);
      await storage.datasets.write(repo, 'ws', SALES, second);
      await assert.rejects(storage.datasets.writeIf(repo, 'ws', SALES, first, unconditional.revision), DatasetRefConflictError,
        'the same ref written again is another revision');
      assert.equal(await storage.datasets.readVersioned(repo, 'ws', 'inputs/none'), null);
    });

    it('removes a ref at only the revision it was read at, and refuses for one that has moved or gone', async (t) => {
      const { storage, repo } = await setup(t);
      const equal = equalFor(DatasetRefType);
      const first: DatasetRef = variant('value', { hash: HASH, versions: new Map([[SALES, HASH]]) });
      const second: DatasetRef = variant('value', { hash: OTHER_HASH, versions: new Map([[SALES, OTHER_HASH]]) });
      const read = await storage.datasets.writeIf(repo, 'ws', SALES, first, null);

      // Written since, and by a writer that wrote what was there
      for (const ref of [second, first]) {
        const { revision } = (await storage.datasets.readVersioned(repo, 'ws', SALES))!;
        const moved = await storage.datasets.writeIf(repo, 'ws', SALES, ref, revision);
        await assert.rejects(storage.datasets.remove(repo, 'ws', SALES, read.revision), DatasetRefConflictError);
        const kept = await storage.datasets.readVersioned(repo, 'ws', SALES);
        assert.ok(kept !== null && equal(kept.ref, ref), 'a refused removal leaves the ref as it was');
        assert.equal(kept.revision, moved.revision, 'and at its revision');
      }

      const { revision } = (await storage.datasets.readVersioned(repo, 'ws', SALES))!;
      await storage.datasets.remove(repo, 'ws', SALES, revision);
      assert.equal(await storage.datasets.readVersioned(repo, 'ws', SALES), null);
      await assert.rejects(storage.datasets.remove(repo, 'ws', SALES, revision), DatasetRefConflictError, 'it has gone');
      await assert.rejects(storage.datasets.writeIf(repo, 'ws', SALES, second, revision), DatasetRefConflictError);

      // Made again, it is another's
      await storage.datasets.writeIf(repo, 'ws', SALES, first, null);
      await assert.rejects(storage.datasets.remove(repo, 'ws', SALES, revision), DatasetRefConflictError);
      assert.notEqual(await storage.datasets.read(repo, 'ws', SALES), null);
    });

    it('lets one of a removal and a write at the same revision land, and refuses the other', async (t) => {
      const { storage, repo } = await setup(t);
      const equal = equalFor(DatasetRefType);
      const first: DatasetRef = variant('value', { hash: HASH, versions: new Map() });
      const second: DatasetRef = variant('value', { hash: OTHER_HASH, versions: new Map() });
      const { revision } = await storage.datasets.writeIf(repo, 'ws', SALES, first, null);

      const [removed, written] = await Promise.allSettled([
        storage.datasets.remove(repo, 'ws', SALES, revision),
        storage.datasets.writeIf(repo, 'ws', SALES, second, revision),
      ]);
      assert.notEqual(removed.status, written.status, `one lands: the removal was ${removed.status}, the write ${written.status}`);
      const refused = removed.status === 'rejected' ? removed : written;
      assert.ok(refused.status === 'rejected' && refused.reason instanceof DatasetRefConflictError);
      const left = await storage.datasets.read(repo, 'ws', SALES);
      if (removed.status === 'fulfilled') assert.equal(left, null, 'the write that was refused put nothing back');
      else assert.ok(left !== null && equal(left, second), 'the removal that was refused took nothing');
    });

    it('never refuses a write by itself: one sent again, its answer lost, is answered as the one write it is, or fails with no conflict', async (t) => {
      const { storage, repo, loseAnswer } = await setup(t);
      if (loseAnswer === undefined) return t.skip('the setup cannot lose an answer: the backend sends no write twice');
      const equal = equalFor(DatasetRefType);
      const first: DatasetRef = variant('value', { hash: HASH, versions: new Map() });
      const sent: DatasetRef = variant('value', { hash: OTHER_HASH, versions: new Map() });
      const theirs: DatasetRef = variant('null', { versions: new Map() });

      for (const [path, another] of [['inputs/alone', false], ['inputs/followed', true]] as const) {
        // One over a ref, and one of a ref there was none of
        for (const at of [path, `${path}/first`]) {
          const before: string | null = at === path ? (await storage.datasets.writeIf(repo, 'ws', at, first, null)).revision : null;
          let landed: string | undefined;
          loseAnswer(async () => {
            const made = await storage.datasets.readVersioned(repo, 'ws', at);
            assert.ok(made !== null && equal(made.ref, sent), 'the first sending landed');
            landed = made.revision;
            if (another) await storage.datasets.writeIf(repo, 'ws', at, theirs, made.revision);
          });
          let failure: unknown;
          const answer: { revision: string } | null = await storage.datasets.writeIf(repo, 'ws', at, sent, before).catch((err: unknown) => {
            failure = err;
            return null;
          });
          assert.ok(landed !== undefined, 'its answer was lost');
          if (answer === null) assert.ok(!(failure instanceof DatasetRefConflictError), `${at}: refused by itself`);
          else assert.equal(answer.revision, landed, `${at}: answered with the revision it made`);
          const now = await storage.datasets.read(repo, 'ws', at);
          assert.ok(now !== null && equal(now, another ? theirs : sent), `${at}: written once, and over nothing written since`);
        }
      }
    });

    it('refuses a workspace\'s name that cannot be one path segment, naming it, before it reads or writes anything', async (t) => {
      const { storage, repo } = await setup(t);
      const ref: DatasetRef = variant('unassigned', null);
      for (const ws of MALFORMED_NAMES['workspace']) {
        const refused = nameRefusal('workspace', ws);
        await assert.rejects(storage.datasets.read(repo, ws, SALES), refused);
        await assert.rejects(storage.datasets.write(repo, ws, SALES, ref), refused);
        await assert.rejects(storage.datasets.readVersioned(repo, ws, SALES), refused);
        await assert.rejects(storage.datasets.writeIf(repo, ws, SALES, ref, null), refused);
        await assert.rejects(storage.datasets.list(repo, ws), refused);
        await assert.rejects(storage.datasets.readAll(repo, ws), refused);
        await assert.rejects(storage.datasets.readMany(repo, ws, [SALES]), refused);
        await assert.rejects(storage.datasets.remove(repo, ws, SALES, 'a-revision'), refused);
        await assert.rejects(storage.datasets.removeAll(repo, ws), refused);
      }
    });
  });
}
