/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The object upload store's contract: what every backend's staged manual-load
 * delivery upload store guarantees (`InMemoryObjectUploadStore`,
 * `WebObjectUploadStore`, and cloud S3/DynamoDB backends).
 */

import { describe, it, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import {
  ArrayType,
  IntegerType,
  StringType,
  StructType,
  encodeBeast2For,
  encodeBeast2PagedFor,
} from '@elaraai/east';
import { MAX_LOAD_BYTES } from '@elaraai/e3-types';
import { computeHash } from '../objects.js';
import type { StorageBackend } from '../storage/interfaces.js';
import type { ObjectUploadStore } from '../transfer/interfaces.js';
import type { ObjectUpload } from '../transfer/types.js';

/** Context provided by a backend setup for {@link objectUploadStoreTests}. */
export interface ObjectUploadStoreContext {
  readonly storage: StorageBackend;
  /** Repository identifier as passed to `storage`. */
  readonly repo: string;
  /** Repository name as stored in `ObjectUpload.repo`. */
  readonly repoName: string;
  /** Deployed workspace holding composite record `orders` with manual sources:
   *  - `erp`: collection `ArrayType(StructType({ id: IntegerType, name: StringType }))`
   *  - `meta`: scalar `StructType({ note: StringType })`
   */
  readonly workspace: string;
  readonly store: ObjectUploadStore;
  /** Stages bytes for an upload (single or multi-part) into the backend's staging area. */
  writeParts(id: string, record: ObjectUpload, parts: readonly Uint8Array[]): Promise<void>;
}

/** Setup factory for {@link objectUploadStoreTests}. */
export type ObjectUploadStoreSetup = (t: TestContext) => Promise<ObjectUploadStoreContext>;

export const OBJECT_UPLOAD_ROWS_TYPE = ArrayType(StructType({ id: IntegerType, name: StringType }));
export const OBJECT_UPLOAD_META_TYPE = StructType({ note: StringType });

/**
 * Registers the object upload store's contract suite over a backend.
 */
export function objectUploadStoreTests(setup: ObjectUploadStoreSetup): void {
  describe('the object upload store', () => {
    it('creates, gets, plans parts, commits a scalar delivery, and answers idempotently', async (t) => {
      const { storage, repo, repoName, workspace, store, writeParts } = await setup(t);
      const bytes = encodeBeast2For(OBJECT_UPLOAD_META_TYPE)({ note: 'hello' });
      const hash = computeHash(bytes);
      const record: ObjectUpload = {
        repo: repoName,
        workspace,
        record: 'orders',
        source: 'meta',
        hash,
        size: BigInt(bytes.byteLength),
      };

      await store.create('obj-scalar-1', record);
      const got = await store.get('obj-scalar-1');
      assert.deepEqual(got, record);

      const partBytes = await store.createParts('obj-scalar-1', record);
      assert.ok(partBytes > 0n);
      assert.equal(await store.getPartBytes('obj-scalar-1'), partBytes);
      const partUrl = await store.getPartUpload('obj-scalar-1', record, 1);
      assert.ok(partUrl.url.length > 0);

      await writeParts('obj-scalar-1', record, [bytes]);
      const status = await store.commit('obj-scalar-1', record);
      assert.equal(status.type, 'completed', `expected completed, got ${status.type}`);
      if (status.type !== 'completed') return;
      assert.equal(status.value.hash, hash);
      assert.equal(status.value.size, BigInt(bytes.byteLength));
      assert.equal(await storage.objects.exists(repo, hash), true, 'stored in object store');

      // Repeated commit is idempotent and getCommitStatus reports the same result.
      const again = await store.commit('obj-scalar-1', record);
      assert.deepEqual(again, status);
      assert.deepEqual(await store.getCommitStatus('obj-scalar-1'), status);
    });

    it('commits a multi-part collection delivery into a canonical segmented manifest', async (t) => {
      const { storage, repo, repoName, workspace, store, writeParts } = await setup(t);
      const rows = Array.from({ length: 40 }, (_, i) => ({ id: BigInt(i), name: `row-${i}` }));
      const bytes = encodeBeast2PagedFor(OBJECT_UPLOAD_ROWS_TYPE)(rows);
      const hash = computeHash(bytes);
      const record: ObjectUpload = {
        repo: repoName,
        workspace,
        record: 'orders',
        source: 'erp',
        hash,
        size: BigInt(bytes.byteLength),
      };

      await store.create('obj-coll-1', record);
      await store.createParts('obj-coll-1', record);
      const mid = Math.floor(bytes.byteLength / 2);
      await writeParts('obj-coll-1', record, [bytes.subarray(0, mid), bytes.subarray(mid)]);

      const status = await store.commit('obj-coll-1', record);
      assert.equal(status.type, 'completed', `expected completed, got ${status.type}: ${status.type === 'failed' ? status.value.message : ''}`);
      if (status.type !== 'completed') return;
      assert.equal(await storage.objects.exists(repo, status.value.hash), true, 'manifest stored in object store');
    });

    it('refuses size and hash mismatches without committing an object', async (t) => {
      const { repoName, workspace, store, writeParts } = await setup(t);
      const bytes = encodeBeast2For(OBJECT_UPLOAD_META_TYPE)({ note: 'real' });

      // Size mismatch
      const badSize: ObjectUpload = {
        repo: repoName,
        workspace,
        record: 'orders',
        source: 'meta',
        hash: computeHash(bytes),
        size: BigInt(bytes.byteLength + 10),
      };
      await store.create('obj-bad-size', badSize);
      await store.createParts('obj-bad-size', badSize);
      await writeParts('obj-bad-size', badSize, [bytes]);
      const sizeStatus = await store.commit('obj-bad-size', badSize);
      assert.equal(sizeStatus.type, 'failed');

      // Hash mismatch
      const badHash: ObjectUpload = {
        repo: repoName,
        workspace,
        record: 'orders',
        source: 'meta',
        hash: 'f'.repeat(64),
        size: BigInt(bytes.byteLength),
      };
      await store.create('obj-bad-hash', badHash);
      await store.createParts('obj-bad-hash', badHash);
      await writeParts('obj-bad-hash', badHash, [bytes]);
      const hashStatus = await store.commit('obj-bad-hash', badHash);
      assert.equal(hashStatus.type, 'failed');
    });

    it('refuses delivery type mismatches with type_mismatch and enforces [0, MAX_LOAD_BYTES]', async (t) => {
      const { repoName, workspace, store, writeParts } = await setup(t);
      const wrongBytes = encodeBeast2For(IntegerType)(42n);
      const wrong: ObjectUpload = {
        repo: repoName,
        workspace,
        record: 'orders',
        source: 'meta',
        hash: computeHash(wrongBytes),
        size: BigInt(wrongBytes.byteLength),
      };
      await store.create('obj-wrong-type', wrong);
      await store.createParts('obj-wrong-type', wrong);
      await writeParts('obj-wrong-type', wrong, [wrongBytes]);
      const status = await store.commit('obj-wrong-type', wrong);
      assert.equal(status.type, 'type_mismatch');

      // Size bounds
      await assert.rejects(
        store.create('obj-neg', { ...wrong, size: -1n }),
        RangeError,
      );
      await assert.rejects(
        store.create('obj-huge', { ...wrong, size: MAX_LOAD_BYTES + 1n }),
        RangeError,
      );
    });
  });
}
