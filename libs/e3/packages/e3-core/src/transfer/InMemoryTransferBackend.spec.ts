/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The local server's upload commits: a commit still running says how far it
 * has taken the upload in, for the client polling it, and how it finished once
 * it has — whether it takes the staged file in, or the object its bytes hash
 * to, as a store whose uploads land in an object store does.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ArrayType, IntegerType, StringType, StructType, encodeBeast2PagedFor, some, variant } from '@elaraai/east';
import e3 from '@elaraai/e3';
import { OBJECT_UPLOAD_META_TYPE, OBJECT_UPLOAD_ROWS_TYPE, objectUploadStoreTests } from '../contract/object-upload-store.js';
import { computeHash } from '../objects.js';
import { packageImport } from '../package-files.js';
import { workspaceCreate } from '../workspaces.js';
import { workspaceDeploy } from '../workspace-files.js';
import { createTestRepo, removeTestRepo, createTempDir, removeTempDir } from '../test-helpers.js';
import { LocalStorage } from '../storage/local/index.js';
import { LocalTaskRunner } from '../execution/LocalTaskRunner.js';
import { transferStagingPath } from '../storage/local/localHelpers.js';
import type { RefStore, StorageBackend } from '../storage/index.js';
import { InMemoryTransferBackend } from './InMemoryTransferBackend.js';

const RowsType = ArrayType(StructType({ id: IntegerType, name: StringType }));

describe('an upload commit', () => {
  let repo: string;
  let tempDir: string;
  let storage: StorageBackend;

  beforeEach(async () => {
    repo = createTestRepo();
    tempDir = createTempDir();
    storage = new LocalStorage(dirname(repo));
    const zip = join(tempDir, 'table-1.0.0.zip');
    await e3.export(e3.package('table', '1.0.0', e3.input('rows', RowsType, variant('value', []))), zip);
    await packageImport(storage, repo, zip);
    await workspaceCreate(storage, repo, 'main');
    await workspaceDeploy(storage, repo, 'main', 'table', '1.0.0');
  });

  afterEach(() => {
    removeTestRepo(repo);
    removeTempDir(tempDir);
  });

  for (const commitAs of ['file', 'object'] as const) {
    it(`says how far it has taken the upload in while it runs, and how it finished once it has, taken in as the staged ${commitAs}`, async () => {
      // The adoption's last write holds until released: the commit has taken the
      // upload in, and has not yet pointed the dataset at it. Taken in as an
      // object, it is adopted as a store whose uploads land in an object store
      // adopts one.
      let release!: () => void;
      const released = new Promise<void>((resolve) => { release = resolve; });
      let reach!: () => void;
      const reached = new Promise<void>((resolve) => { reach = resolve; });
      const refs = Object.create(storage.refs) as RefStore;
      refs.adoptionWrite = async (...args) => {
        reach();
        await released;
        return storage.refs.adoptionWrite(...args);
      };
      const held = Object.assign(Object.create(storage) as StorageBackend, { refs });
      const uploads = new InMemoryTransferBackend({
        storage: held, getRepoPath: () => repo, getRunner: (repoPath) => new LocalTaskRunner(repoPath), commitAs,
      }).datasetUpload;

      // A delivery the Writer wrote, staged as its parts stage it.
      const data = encodeBeast2PagedFor(RowsType)(Array.from({ length: 100 }, (_, i) => ({ id: BigInt(i), name: `row ${i}` })));
      const record = { repo: 'r', workspace: 'main', path: 'inputs/rows', hash: computeHash(data), size: BigInt(data.byteLength) };
      await uploads.create('u1', record);
      await uploads.createParts('u1', record);
      writeFileSync(transferStagingPath(repo, 'u1'), data);

      const committing = uploads.commit('u1', record);
      await reached;
      assert.deepEqual(await uploads.getCommitStatus('u1'), variant('processing', some({
        path: 'inputs/rows',
        step: variant('taking_in', { pieces: 1n, done: 1n }),
        bytes: BigInt(data.byteLength),
        total: BigInt(data.byteLength),
      })), 'its one piece taken in, and not yet named by the dataset');

      release();
      assert.deepEqual(await committing, variant('completed', null));
      assert.deepEqual(await uploads.getCommitStatus('u1'), variant('completed', null));
    });
  }
});

for (const commitAs of ['file', 'object'] as const) {
  describe(`InMemoryObjectUploadStore (commitAs=${commitAs})`, () => {
    objectUploadStoreTests(async (t) => {
      const repo = createTestRepo();
      const tempDir = createTempDir();
      t.after(() => {
        removeTestRepo(repo);
        removeTempDir(tempDir);
      });
      const storage = new LocalStorage(dirname(repo));
      const RowType = StructType({ name: StringType });
      const orders = e3.recordComposite('orders', RowType, {
        sources: (source) => ({
          erp: source.loadDiff(IntegerType, OBJECT_UPLOAD_ROWS_TYPE, ($, rows, emit) => {
            $.for(rows, ($, row) => {
              $(emit(row.id, { name: row.name }));
            });
          }),
          meta: source.loadDiff(StringType, OBJECT_UPLOAD_META_TYPE, ($, doc, emit) => {
            $(emit('meta', { name: doc.note }));
          }),
        }),
      });
      const zip = join(tempDir, 'orders-1.0.0.zip');
      await e3.export(e3.package('orders-pkg', '1.0.0', orders), zip);
      await packageImport(storage, repo, zip);
      await workspaceCreate(storage, repo, 'main');
      await workspaceDeploy(storage, repo, 'main', 'orders-pkg', '1.0.0');
      const transfer = new InMemoryTransferBackend({
        storage,
        getRepoPath: () => repo,
        getRunner: (repoPath) => new LocalTaskRunner(repoPath),
        commitAs,
      });
      return {
        storage,
        repo,
        repoName: 'r',
        workspace: 'main',
        store: transfer.objectUpload,
        async writeParts(id, _record, parts) {
          const total = parts.reduce((acc, p) => acc + p.byteLength, 0);
          const merged = new Uint8Array(total);
          let off = 0;
          for (const part of parts) {
            merged.set(part, off);
            off += part.byteLength;
          }
          writeFileSync(transferStagingPath(repo, id), merged);
        },
      };
    });
  });
}
