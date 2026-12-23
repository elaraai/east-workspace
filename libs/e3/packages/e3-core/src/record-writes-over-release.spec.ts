/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The writes a released e3 made to its records, made again by this build over
 * the same records: each is answered as the release answered it, and leaves the
 * state the release left, hash for hash (#1990, F1).
 *
 * The records are the package release 1.0.139 exported and what it answered, in
 * `test/fixtures/release-1.0.139/`, as `test/generate-record-writes-fixture.mjs`
 * wrote them with that release's packages: plain and composite records, and
 * every kind of index. That release decodes each segment a write touches whole and
 * encodes it again, where this build patches it as it streams, so the two
 * implementations are held to one answer.
 *
 * The repository's bytes are too many to keep, so the fixture holds their
 * hashes. Each record is filled here from the same rows, and the state that
 * leaves is held to the release's as each write's is. A state's hash covers its
 * manifests, and theirs every segment, so where they are equal the writes are
 * made over the release's own rows and indexes, byte for byte.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as east from '@elaraai/east';
import { decodeCollectionManifest } from '@elaraai/e3-types';
import { packageImport } from './package-files.js';
import { splicePrimaryManifest } from './record-composite.js';
import { verifyRecord } from './record-verify.js';
import { readRecordState } from './record-state.js';
import { recordMutate, recordSystemCommit, type MutationOutcome } from './records.js';
import { LocalStorage } from './storage/local/index.js';
import { createTestRepo, removeTestRepo } from './test-helpers.js';
import { datasetWrite } from './trees.js';
import { InProcessUnitRunner } from './verify/sim-cluster.js';
import { workspaceDeploy } from './workspace-files.js';
import { workspaceCreate } from './workspaces.js';
import type { StorageBackend, TaskRunner } from './index.js';

/** What the 1.0.139 release exported, and how it answered each write. */
const RELEASED = fileURLToPath(new URL('../../test/fixtures/release-1.0.139/', import.meta.url));

/** What a record was filled to, and how each write to it was answered. */
interface Answered {
  name: string;
  filled: string;
  writes: Array<{ what: string; answer: { kind: MutationOutcome['kind'] } & Record<string, unknown> }>;
}

/** What `record-writes.json` says of the release. */
interface Released {
  release: string;
  package: { name: string; version: string };
  records: Answered[];
}

/** `test/record-writes.mjs`: the records, and the writes made to each, which the release's generator runs too. */
interface RecordWrites {
  recordsOf(of: typeof east): Array<{ name: string }>;
  writeRecord(record: { name: string }, e3: {
    east: typeof east;
    core: {
      datasetWrite: typeof datasetWrite;
      splicePrimaryManifest: typeof splicePrimaryManifest;
      recordSystemCommit: typeof recordSystemCommit;
      recordMutate: typeof recordMutate;
      readRecordState: typeof readRecordState;
    };
    types: { decodeCollectionManifest: typeof decodeCollectionManifest };
    storage: StorageBackend;
    runner: TaskRunner;
    repo: string;
    ws: string;
    committed?: (what: string) => Promise<void>;
  }): Promise<Answered>;
}

const WS = 'main';
/**
 * The writes after which each index is built again and held to what the writes left: the last of those that change a
 * record in part, whose state every one before it led to, and the last of all. The others are held by their hashes
 * alone, as a rebuild takes longer than the write.
 */
const REBUILT = ['the first row of every segment deleted', 'and inserted again'];
const { recordsOf, writeRecord } = await import(new URL('../../test/record-writes.mjs', import.meta.url).href) as RecordWrites;
const released = JSON.parse(await readFile(join(RELEASED, 'record-writes.json'), 'utf8')) as Released;
const records = recordsOf(east);

describe('the writes a released e3 made to its records, made again by this build', () => {
  let repo: string;
  let storage: StorageBackend;
  let runner: TaskRunner;

  beforeEach(async () => {
    repo = createTestRepo();
    storage = new LocalStorage(dirname(repo));
    runner = new InProcessUnitRunner({ repo });
    await packageImport(storage, repo, join(RELEASED, 'record-writes.zip'));
    await workspaceCreate(storage, repo, WS);
    await workspaceDeploy(storage, repo, WS, released.package.name, released.package.version, { runner });
  });

  afterEach(() => {
    removeTestRepo(repo);
  });

  it('has the release answer for every record written', () => {
    assert.deepEqual(released.records.map(({ name }) => name), records.map(({ name }) => name));
  });

  for (const [at, record] of records.entries()) {
    it(`${record.name}: every write answered as the release answered it, its indexes equal to a rebuild`, async () => {
      const rebuilt = new Set(REBUILT);
      const answered = await writeRecord(record, {
        east,
        core: { datasetWrite, splicePrimaryManifest, recordSystemCommit, recordMutate, readRecordState },
        types: { decodeCollectionManifest },
        storage, runner, repo, ws: WS,
        committed: async (what) => {
          if (!rebuilt.delete(what)) return;
          const report = await verifyRecord(storage, repo, WS, record.name, { tier: 'equivalence', historyLimit: 1 });
          assert.deepEqual(report.issues, [], what);
        },
      });
      assert.deepEqual(answered, released.records[at]);
      assert.deepEqual([...rebuilt], [], 'a write a rebuild is made after was not made');
    });
  }
});
