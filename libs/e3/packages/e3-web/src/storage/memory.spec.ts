/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The adapters in memory, held to the adapters' contract: what e3's Node
 * test pass runs every store suite over, and a page opened with
 * `persist: false` keeps its repositories in.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CONTRACT_READ_CHUNK,
  blobsContract,
  filesContract,
  locksContract,
  recordsContract,
  runAdapterCase,
  type AdapterSetup,
  type BlobsSetup,
  type FilesSetup,
  type LocksSetup,
  type RecordsSetup,
} from '../testing/adapter-contract.js';
import { FILE_READ_CHUNK } from './adapters.js';
import { MemoryBlobs, MemoryFiles, MemoryLockSpace, MemoryRecordStore, openMemoryRecords } from './memory.js';

const records: AdapterSetup<RecordsSetup> = (cleanup) => {
  const store = new MemoryRecordStore();
  return Promise.resolve({
    open: () => {
      const adapter = openMemoryRecords(store);
      cleanup(() => adapter.close());
      return Promise.resolve(adapter);
    },
  });
};

const blobs: AdapterSetup<BlobsSetup> = () => Promise.resolve({ blobs: new MemoryBlobs() });

const locks: AdapterSetup<LocksSetup> = (cleanup) => {
  const space = new MemoryLockSpace();
  return Promise.resolve({
    open: async () => {
      const adapter = await space.open();
      cleanup(() => adapter.close());
      return adapter;
    },
  });
};

const files: AdapterSetup<FilesSetup> = async () => {
  const adapter = new MemoryFiles({ readChunk: CONTRACT_READ_CHUNK });
  await adapter.mkdir('/scratch');
  return { files: adapter, dir: '/scratch', join: (dir, name) => `${dir}/${name}` };
};

describe('the adapters in memory', () => {
  describe('records', () => {
    for (const adapterCase of recordsContract) it(adapterCase.name, () => runAdapterCase(adapterCase, records));
  });
  describe('blobs', () => {
    for (const adapterCase of blobsContract) it(adapterCase.name, () => runAdapterCase(adapterCase, blobs));
  });
  describe('locks', () => {
    for (const adapterCase of locksContract) it(adapterCase.name, () => runAdapterCase(adapterCase, locks));

    it('releases a granted waiter hold if close() or signal.abort() races before microtask resume', async () => {
      // Race A: close() fires synchronously after hold1.release() grants session 2
      const space = new MemoryLockSpace();
      const s1 = await space.open();
      const s2 = await space.open();
      const s3 = await space.open();
      try {
        const h1 = await s1.acquire('res', 'exclusive');
        assert.ok(h1 !== null);
        const p2 = s2.acquire('res', 'exclusive', { wait: true });
        // Release synchronously grants waiter inside space.process(), queuing
        // p2's resume microtask; close() runs BEFORE that microtask!
        void h1.release();
        await s2.close();
        assert.equal(await p2, null, 'closed session returns null instead of leaking hold');
        const h3 = await s3.acquire('res', 'exclusive');
        assert.ok(h3 !== null, 'third session acquires cleanly without deadlock');
        await h3.release();

        // Race B: signal.abort() fires synchronously after h1b.release() grants waiter
        const s4 = await space.open();
        try {
          const h1b = await s1.acquire('res2', 'exclusive');
          assert.ok(h1b !== null);
          const ac = new AbortController();
          const p4 = s4.acquire('res2', 'exclusive', { wait: true, signal: ac.signal });
          void h1b.release();
          ac.abort(new Error('late-abort'));
          await assert.rejects(p4, /late-abort/);
          const h3b = await s3.acquire('res2', 'exclusive');
          assert.ok(h3b !== null, 'aborted waiter releases hold cleanly');
          await h3b.release();
        } finally {
          await s4.close();
        }
      } finally {
        await s1.close();
        await s3.close();
      }
    });
  });
  describe('files', () => {
    for (const adapterCase of filesContract) it(adapterCase.name, () => runAdapterCase(adapterCase, files));

    it('reads in slices of FILE_READ_CHUNK unless made with another size, and refuses one that is not a whole number of bytes greater than zero', async () => {
      const adapter = new MemoryFiles();
      await adapter.mkdir('/scratch');
      await adapter.write('/scratch/file', new Uint8Array(2 * FILE_READ_CHUNK + 1));
      const chunks: number[] = [];
      for await (const chunk of adapter.read('/scratch/file')) chunks.push(chunk.length);
      assert.deepEqual(chunks, [FILE_READ_CHUNK, FILE_READ_CHUNK, 1]);
      for (const readChunk of [0, -1, 1.5, Number.NaN]) {
        assert.throws(() => new MemoryFiles({ readChunk }), RangeError, `a read size of ${readChunk}`);
      }
    });
  });
});
