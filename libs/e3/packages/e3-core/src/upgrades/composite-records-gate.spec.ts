/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Verifies the composite-records repository upgrade gate (#1465):
 * - registered as the 10th shared upgrade in `REPOSITORY_UPGRADES`
 * - idempotent no-op over repositories written by prior releases
 * - blocks older releases that do not know `composite-records-gate` via `RepoLayoutError`.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { E3_RELEASE } from '@elaraai/e3-types';
import { RepoLayoutError } from '../errors.js';
import { REPOSITORY_UPGRADES, newRepositoryRecord, repositoryOpen } from '../repository-record.js';
import { InMemoryStorage } from '../storage/in-memory/InMemoryStorage.js';
import { COMPOSITE_RECORDS_GATE, compositeRecordsGate } from './composite-records-gate.js';

describe('composite-records-gate', () => {
  it('is registered in REPOSITORY_UPGRADES and applies idempotently', async () => {
    assert.ok(REPOSITORY_UPGRADES.includes(compositeRecordsGate), 'composite-records-gate is registered');
    const storage = new InMemoryStorage();
    await storage.repos.create('repo');
    await storage.refs.repositoryWrite('repo', newRepositoryRecord(storage.upgrades));
    const before = await repositoryOpen(storage, 'repo');
    assert.ok(before.upgrades.some((u) => u.name === COMPOSITE_RECORDS_GATE));

    // Simulate a repository created before composite-records-gate existed.
    await storage.refs.repositoryWrite('repo', {
      release: '1.0.122',
      upgrades: before.upgrades.filter((u) => u.name !== COMPOSITE_RECORDS_GATE),
    });
    const after = await repositoryOpen(storage, 'repo');
    assert.equal(after.upgrades.at(-1)?.name, COMPOSITE_RECORDS_GATE);
    assert.equal(after.upgrades.at(-1)?.release, E3_RELEASE);

    // Calling apply directly is a pure no-op returning null.
    assert.equal(await compositeRecordsGate.apply(storage, 'repo', null, Date.now() + 60_000), null);
  });

  it('refuses older releases that do not know composite-records-gate', async () => {
    const storage = new InMemoryStorage();
    await storage.repos.create('repo');
    await storage.refs.repositoryWrite('repo', newRepositoryRecord(storage.upgrades));
    await repositoryOpen(storage, 'repo');

    const idx = REPOSITORY_UPGRADES.indexOf(compositeRecordsGate);
    assert.ok(idx >= 0);
    REPOSITORY_UPGRADES.splice(idx, 1);
    try {
      await assert.rejects(
        repositoryOpen(storage, 'repo'),
        (err: unknown) => err instanceof RepoLayoutError && err.upgrade?.name === COMPOSITE_RECORDS_GATE,
      );
    } finally {
      REPOSITORY_UPGRADES.splice(idx, 0, compositeRecordsGate);
    }
  });
});
