/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The gate for programs that functions run before (#2100): it is applied once to a repository an
 * earlier release wrote, rewriting nothing, and keeps out a release that does
 * not know it.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { E3_RELEASE } from '@elaraai/e3-types';
import { RepoLayoutError } from '../errors.js';
import { REPOSITORY_UPGRADES, newRepositoryRecord, repositoryOpen } from '../repository-record.js';
import { InMemoryStorage } from '../storage/in-memory/InMemoryStorage.js';
import { TWO_PASS_PROGRAMS_GATE, twoPassProgramsGate } from './two-pass-programs-gate.js';

/** A new repository of this release. */
async function repository(): Promise<InMemoryStorage> {
  const storage = new InMemoryStorage();
  await storage.repos.create('repo');
  await storage.refs.repositoryWrite('repo', newRepositoryRecord(storage.upgrades));
  return storage;
}

describe('two-pass-programs-gate', () => {
  it('is applied once to a repository release 1.0.147 wrote', async () => {
    const storage = await repository();
    const record = await repositoryOpen(storage, 'repo');
    const before = { release: '1.0.147', upgrades: record.upgrades.filter(({ name }) => name !== TWO_PASS_PROGRAMS_GATE) };
    assert.equal(before.upgrades.length, record.upgrades.length - 1);
    await storage.refs.repositoryWrite('repo', before);

    const opened = await repositoryOpen(storage, 'repo');
    assert.deepEqual(opened, { release: E3_RELEASE, upgrades: [...before.upgrades, { name: TWO_PASS_PROGRAMS_GATE, release: E3_RELEASE }] });
    assert.deepEqual(await repositoryOpen(storage, 'repo'), opened);
    assert.equal(await twoPassProgramsGate.apply(storage, 'repo', null, Date.now() + 60_000), null);
  });

  it('keeps out a release that does not know it', async () => {
    const storage = await repository();
    const at = REPOSITORY_UPGRADES.indexOf(twoPassProgramsGate);
    assert.equal(at, REPOSITORY_UPGRADES.length - 1, 'the last step: a release appends its own');
    REPOSITORY_UPGRADES.splice(at, 1);
    try {
      await assert.rejects(repositoryOpen(storage, 'repo'), (err: unknown) => err instanceof RepoLayoutError && err.upgrade?.name === TWO_PASS_PROGRAMS_GATE);
    } finally {
      REPOSITORY_UPGRADES.splice(at, 0, twoPassProgramsGate);
    }
  });
});
