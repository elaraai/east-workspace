/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { computeHash, isObjectHash } from './objects.js';
import { computeHash as nodeComputeHash } from './objects-node.js';
import * as root from './index.js';
import * as portable from './portable.js';
import {
  objectWrite,
  objectWriteStream,
  objectRead,
  objectExists,
  LocalObjectStore,
} from './storage/local/LocalObjectStore.js';
import { objectPath, objectAbbrev } from './storage/local/localHelpers.js';
import { ObjectNotFoundError } from './errors.js';
import { createTestRepo, removeTestRepo } from './test-helpers.js';

describe('objects', () => {
  let testRepo: string;

  beforeEach(() => {
    testRepo = createTestRepo();
  });

  afterEach(() => {
    removeTestRepo(testRepo);
  });

  describe('computeHash', () => {
    it('computes correct SHA256 hash', () => {
      const data = new Uint8Array([1, 2, 3]);
      const hash = computeHash(data);

      // Expected hash for [1, 2, 3]
      assert.strictEqual(hash, '039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81');
    });

    it('returns same hash for same data', () => {
      const data = new Uint8Array([1, 2, 3]);
      const hash1 = computeHash(data);
      const hash2 = computeHash(data);

      assert.strictEqual(hash1, hash2);
    });

    it('returns different hash for different data', () => {
      const data1 = new Uint8Array([1, 2, 3]);
      const data2 = new Uint8Array([1, 2, 4]);

      const hash1 = computeHash(data1);
      const hash2 = computeHash(data2);

      assert.notStrictEqual(hash1, hash2);
    });

    it('handles empty data', () => {
      const data = new Uint8Array([]);
      const hash = computeHash(data);

      // SHA256 hash of empty data
      assert.strictEqual(hash, 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    });

    it('handles large data', () => {
      const data = new Uint8Array(1024 * 1024); // 1MB of zeros
      const hash = computeHash(data);

      assert.strictEqual(typeof hash, 'string');
      assert.strictEqual(hash.length, 64); // SHA256 produces 64 hex chars
    });

    it('is, through the root entry, Node\'s own SHA-256: a function other than the portable entry\'s, East\'s', () => {
      assert.strictEqual(root.computeHash, nodeComputeHash, 'the root entry\'s is the Node module\'s');
      assert.strictEqual(portable.computeHash, computeHash, 'the portable entry\'s is East\'s');
      assert.notStrictEqual(root.computeHash, portable.computeHash, 'the two entries hash with different functions');
    });

    it('gives the digest Node\'s own SHA-256 gives, byte for byte, at every length to 300 bytes and at several megabytes', async () => {
      // Bytes no two runs differ in: a xorshift stream from a fixed seed.
      const bytes = (length: number, seed: number): Uint8Array => {
        const out = new Uint8Array(length);
        let state = seed >>> 0 || 1;
        for (let i = 0; i < length; i++) {
          state ^= state << 13;
          state ^= state >>> 17;
          state ^= state << 5;
          out[i] = state & 0xff;
        }
        return out;
      };

      // Either side of the 55/56-byte padding split and of each 64-byte block,
      // for the first few blocks.
      for (let length = 0; length <= 300; length++) {
        const data = bytes(length, length + 1);
        assert.strictEqual(computeHash(data), nodeComputeHash(data), `${length} bytes`);
      }
      // Several megabytes, not a whole number of blocks.
      const large = bytes(3 * 1024 * 1024 + 7, 0x5eed);
      assert.strictEqual(computeHash(large), nodeComputeHash(large), 'several megabytes');
      // A view into a larger buffer hashes its own bytes, and a Buffer as the
      // Uint8Array it is.
      const view = large.subarray(1001, 1001 + 70_000);
      assert.strictEqual(computeHash(view), nodeComputeHash(view), 'a view with an offset');
      assert.strictEqual(computeHash(Buffer.from(view)), nodeComputeHash(view), 'a Buffer');
      // And the local store, which hashes its own writes, names them alike.
      assert.strictEqual(await objectWrite(testRepo, large), computeHash(large), 'the local store\'s name for it');
    });
  });

  describe('isObjectHash', () => {
    it('takes the form computeHash gives, and nothing a path could be made of', () => {
      assert.strictEqual(isObjectHash(computeHash(new Uint8Array([1, 2, 3]))), true);
      for (const value of ['', 'a'.repeat(63), 'a'.repeat(65), 'A'.repeat(64), `${'a'.repeat(62)}..`, `../${'a'.repeat(61)}`, `${'a'.repeat(63)}g`]) {
        assert.strictEqual(isObjectHash(value), false, JSON.stringify(value));
      }
    });
  });

  describe('objectWrite', () => {
    it('stores and returns hash', async () => {
      const data = new Uint8Array([1, 2, 3]);
      const hash = await objectWrite(testRepo, data);

      assert.strictEqual(hash, '039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81');
    });

    it('creates correct directory structure', async () => {
      const data = new Uint8Array([1, 2, 3]);
      const hash = await objectWrite(testRepo, data);

      const dirName = hash.slice(0, 2);
      const fileName = hash.slice(2) + '.beast2';
      const filePath = join(testRepo, 'objects', dirName, fileName);

      const stored = readFileSync(filePath);
      assert.deepStrictEqual(new Uint8Array(stored), data);
    });

    it('deduplicates identical data', async () => {
      const data = new Uint8Array([1, 2, 3]);

      const hash1 = await objectWrite(testRepo, data);
      const hash2 = await objectWrite(testRepo, data);

      assert.strictEqual(hash1, hash2);

      // Verify only one file exists
      const dirName = hash1.slice(0, 2);
      const fileName = hash1.slice(2) + '.beast2';
      const filePath = join(testRepo, 'objects', dirName, fileName);

      const stored = readFileSync(filePath);
      assert.deepStrictEqual(new Uint8Array(stored), data);
    });

    it('handles concurrent writes to same hash', async () => {
      const data = new Uint8Array([1, 2, 3]);

      // Concurrent writes
      const [hash1, hash2, hash3] = await Promise.all([
        objectWrite(testRepo, data),
        objectWrite(testRepo, data),
        objectWrite(testRepo, data),
      ]);

      assert.strictEqual(hash1, hash2);
      assert.strictEqual(hash2, hash3);

      // Verify data is correct
      const dirName = hash1.slice(0, 2);
      const fileName = hash1.slice(2) + '.beast2';
      const filePath = join(testRepo, 'objects', dirName, fileName);

      const stored = readFileSync(filePath);
      assert.deepStrictEqual(new Uint8Array(stored), data);
    });

    it('stores empty data', async () => {
      const data = new Uint8Array([]);
      const hash = await objectWrite(testRepo, data);

      assert.strictEqual(hash, 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    });

    it('stores large data', async () => {
      const data = new Uint8Array(1024 * 1024); // 1MB
      data.fill(42);

      const hash = await objectWrite(testRepo, data);
      const loaded = await objectRead(testRepo, hash);

      assert.deepStrictEqual(new Uint8Array(loaded), data);
    });
  });

  describe('objectWriteStream', () => {
    it('stores stream and returns hash', async () => {
      const data = new Uint8Array([1, 2, 3]);
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(data);
          controller.close();
        },
      });

      const hash = await objectWriteStream(testRepo, stream);

      assert.strictEqual(hash, '039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81');
    });

    it('stores chunked stream correctly', async () => {
      const chunk1 = new Uint8Array([1, 2]);
      const chunk2 = new Uint8Array([3]);

      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(chunk1);
          controller.enqueue(chunk2);
          controller.close();
        },
      });

      const hash = await objectWriteStream(testRepo, stream);
      const loaded = await objectRead(testRepo, hash);

      // Should reconstruct [1, 2, 3]
      assert.deepStrictEqual(new Uint8Array(loaded), new Uint8Array([1, 2, 3]));
    });

    it('deduplicates stream with existing object', async () => {
      const data = new Uint8Array([1, 2, 3]);

      // Store via regular objectWrite first
      const hash1 = await objectWrite(testRepo, data);

      // Store same data via stream
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(data);
          controller.close();
        },
      });

      const hash2 = await objectWriteStream(testRepo, stream);

      assert.strictEqual(hash1, hash2);
    });

    it('streams many chunks with an incremental hash and leaves no staging files', async () => {
      // Chunked content whose total (1 MB) dwarfs any one chunk — the
      // streaming write hashes and persists per chunk, never buffering the
      // object (the bound the partition splice relies on).
      const chunkCount = 64;
      const chunks = Array.from({ length: chunkCount }, (_, i) => {
        const chunk = new Uint8Array(16 * 1024);
        for (let j = 0; j < chunk.length; j++) chunk[j] = (i * 31 + j * 7) % 251;
        return chunk;
      });
      const whole = new Uint8Array(chunkCount * 16 * 1024);
      chunks.forEach((chunk, i) => whole.set(chunk, i * 16 * 1024));

      const store = new LocalObjectStore();
      async function* generate(): AsyncIterable<Uint8Array> {
        yield* chunks;
      }
      const hash = await store.writeStream(testRepo, generate());

      assert.strictEqual(hash, computeHash(whole), 'incremental hash equals the whole-content hash');
      assert.deepStrictEqual(new Uint8Array(await store.read(testRepo, hash)), whole);
      const staging = readdirSync(join(testRepo, 'objects')).filter((f) => f.endsWith('.partial'));
      assert.deepStrictEqual(staging, [], 'no staging files remain');
    });

    it('cleans its staging file when the chunk stream throws', async () => {
      const store = new LocalObjectStore();
      async function* failing(): AsyncIterable<Uint8Array> {
        yield new Uint8Array([1, 2, 3]);
        throw new Error('source failed');
      }
      await assert.rejects(() => store.writeStream(testRepo, failing()), /source failed/);
      const staging = readdirSync(join(testRepo, 'objects')).filter((f) => f.endsWith('.partial'));
      assert.deepStrictEqual(staging, [], 'the failed write must not leave a staging file');
    });
  });

  describe('writeOrdered', () => {
    const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
    /** The staging files left anywhere under the repository's objects. */
    const stagingFiles = (): string[] =>
      (readdirSync(join(testRepo, 'objects'), { recursive: true }) as string[]).filter((f) => f.endsWith('.partial'));

    it('stores a batch in the order given and leaves no staging file', async () => {
      const store = new LocalObjectStore();
      const batch = Array.from({ length: 40 }, (_, i) => bytes(`object ${i}`));
      const hashes = await store.writeOrdered(testRepo, batch);

      assert.deepStrictEqual(hashes, batch.map((data) => computeHash(data)));
      for (const [i, hash] of hashes.entries()) {
        assert.deepStrictEqual(new Uint8Array(readFileSync(objectPath(testRepo, hash))), batch[i]);
      }
      assert.deepStrictEqual(stagingFiles(), [], 'no staging files remain');
    });

    it('names no object given after one that cannot be staged, stores those given before it, and leaves no staging file', async () => {
      // An object is given its name only once the object given before it has
      // one. An object that cannot be staged — a file has taken its
      // directory's name — therefore keeps the one given after it out of the
      // store, which a batch that promises no order would store; the one
      // given before it names nothing of either, and is stored.
      const store = new LocalObjectStore();
      const [first, blocked, last] = [bytes('given first'), bytes('cannot be staged'), bytes('given last')];
      const directories = [first, blocked, last].map((data) => computeHash(data!).slice(0, 2));
      assert.strictEqual(new Set(directories).size, 3, 'each object goes in a directory of its own');
      mkdirSync(join(testRepo, 'objects'), { recursive: true });
      writeFileSync(join(testRepo, 'objects', directories[1]!), 'a file where a directory goes');

      await assert.rejects(store.writeOrdered(testRepo, [first!, blocked!, last!]));
      assert.deepStrictEqual(await store.list(testRepo), [computeHash(first!)], 'the object given before it is stored, and none after it');
      assert.deepStrictEqual(stagingFiles(), [], 'no staging files remain');

      // With its directory free the same batch is stored whole.
      rmSync(join(testRepo, 'objects', directories[1]!));
      const hashes = await store.writeOrdered(testRepo, [first!, blocked!, last!]);
      assert.deepStrictEqual((await store.list(testRepo)).sort(), [...hashes].sort());
    });

    it('gives a long batch its names in the order given, however long each object takes to stage', async () => {
      // Objects of very different sizes, the largest first: the small ones
      // are staged long before it is, and still named after it. Each object
      // holds the hashes of those before it, as a manifest names its segments,
      // and a reader that finds one must find every one it names.
      const store = new LocalObjectStore();
      const batch: Uint8Array[] = [new Uint8Array(8 * 1024 * 1024).fill(7)];
      for (let i = 1; i < 48; i++) batch.push(bytes(`names ${computeHash(batch[i - 1]!)}`));
      const hashes = batch.map((data) => computeHash(data));

      const writing = store.writeOrdered(testRepo, batch);
      let looks = 0;
      let done = false;
      void writing.finally(() => { done = true; }).catch(() => { /* raised below */ });
      while (!done) {
        // Looked for from the last to the first: an object found is held from
        // then on, so every object given before it is found after it
        let found: number | undefined;
        for (let i = hashes.length - 1; i >= 0; i--) {
          const held = await store.exists(testRepo, hashes[i]!);
          if (found !== undefined) assert.ok(held, `object ${i} is held once object ${found}, given after it, is`);
          else if (held) found = i;
        }
        looks++;
      }
      assert.deepStrictEqual(await writing, hashes);
      assert.ok(looks > 0);
      assert.deepStrictEqual((await store.list(testRepo)).sort(), [...hashes].sort());
      assert.deepStrictEqual(stagingFiles(), [], 'no staging files remain');
    });

    it('re-references an object it holds and stores the rest, each once', async () => {
      const store = new LocalObjectStore();
      const held = await store.write(testRepo, bytes('held'));
      const hashes = await store.writeOrdered(testRepo, [bytes('new'), bytes('held'), bytes('new')]);

      assert.deepStrictEqual(hashes, [computeHash(bytes('new')), held, computeHash(bytes('new'))]);
      assert.strictEqual(await store.count(testRepo), 2);
      assert.deepStrictEqual(stagingFiles(), [], 'no staging files remain');
    });
  });

  describe('objectRead', () => {
    it('loads stored object', async () => {
      const data = new Uint8Array([1, 2, 3]);
      const hash = await objectWrite(testRepo, data);

      const loaded = await objectRead(testRepo, hash);

      assert.deepStrictEqual(new Uint8Array(loaded), data);
    });

    it('throws on non-existent hash', async () => {
      const fakeHash = 'a'.repeat(64);

      await assert.rejects(
        async () => await objectRead(testRepo, fakeHash),
        ObjectNotFoundError
      );
    });

    it('round-trips correctly', async () => {
      const original = new Uint8Array([7, 8, 9, 10, 11]);
      const hash = await objectWrite(testRepo, original);
      const loaded = await objectRead(testRepo, hash);

      assert.deepStrictEqual(new Uint8Array(loaded), original);
    });
  });

  describe('readRange', () => {
    it('reads exact byte ranges without the whole object', async () => {
      const data = new Uint8Array(Array.from({ length: 1000 }, (_, i) => i % 251));
      const store = new LocalObjectStore();
      const hash = await store.write(testRepo, data);

      assert.deepStrictEqual(await store.readRange(testRepo, hash, 0, 10), data.subarray(0, 10));
      assert.deepStrictEqual(await store.readRange(testRepo, hash, 500, 100), data.subarray(500, 600));
      assert.deepStrictEqual(await store.readRange(testRepo, hash, 990, 10), data.subarray(990, 1000));
    });

    it('clamps a range past the end to the available bytes', async () => {
      const data = new Uint8Array([1, 2, 3, 4, 5]);
      const store = new LocalObjectStore();
      const hash = await store.write(testRepo, data);

      assert.deepStrictEqual(await store.readRange(testRepo, hash, 3, 100), data.subarray(3));
    });

    it('throws on non-existent hash', async () => {
      const store = new LocalObjectStore();
      await assert.rejects(
        () => store.readRange(testRepo, 'a'.repeat(64), 0, 10),
        ObjectNotFoundError
      );
    });
  });

  describe('objectExists', () => {
    it('returns true for existing object', async () => {
      const data = new Uint8Array([1, 2, 3]);
      const hash = await objectWrite(testRepo, data);

      const exists = await objectExists(testRepo, hash);

      assert.strictEqual(exists, true);
    });

    it('returns false for non-existent object', async () => {
      const fakeHash = 'a'.repeat(64);

      const exists = await objectExists(testRepo, fakeHash);

      assert.strictEqual(exists, false);
    });
  });

  describe('objectPath', () => {
    it('returns correct path', () => {
      const hash = '039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81';
      const path = objectPath(testRepo, hash);

      // objectPath uses path.join (OS separator); normalize before comparing
      // so the assertion holds on Windows too.
      assert.ok(path.replace(/\\/g, '/').endsWith('objects/03/9058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81.beast2'));
    });

    it('matches actual stored location', async () => {
      const data = new Uint8Array([1, 2, 3]);
      const hash = await objectWrite(testRepo, data);

      const path = objectPath(testRepo, hash);
      const stored = readFileSync(path);

      assert.deepStrictEqual(new Uint8Array(stored), data);
    });
  });

  describe('objectAbbrev', () => {
    it('returns minLength for single object', async () => {
      const data = new Uint8Array([1, 2, 3]);
      const hash = await objectWrite(testRepo, data);

      const abbrevLen = await objectAbbrev(testRepo, hash);

      assert.strictEqual(abbrevLen, 4); // default minLength
    });

    it('respects custom minLength', async () => {
      const data = new Uint8Array([1, 2, 3]);
      const hash = await objectWrite(testRepo, data);

      const abbrevLen = await objectAbbrev(testRepo, hash, 8);

      assert.strictEqual(abbrevLen, 8);
    });

    it('returns minLength for non-existent hash', async () => {
      const fakeHash = 'a'.repeat(64);

      const abbrevLen = await objectAbbrev(testRepo, fakeHash);

      assert.strictEqual(abbrevLen, 4);
    });

    it('increases length when objects share prefix', async () => {
      // Store multiple objects - some may share prefix characters
      const hashes: string[] = [];
      for (let i = 0; i < 100; i++) {
        const data = new Uint8Array([i, i + 1, i + 2, i + 3]);
        const hash = await objectWrite(testRepo, data);
        hashes.push(hash);
      }

      // For each hash, verify abbrev length is sufficient
      for (const hash of hashes) {
        const abbrevLen = await objectAbbrev(testRepo, hash);
        const prefix = hash.slice(0, abbrevLen);

        // Count how many hashes share this prefix
        const matching = hashes.filter((h) => h.startsWith(prefix));
        assert.strictEqual(matching.length, 1, `Prefix ${prefix} should be unique`);
      }
    });

    it('returns full length when all chars needed', async () => {
      // This is hard to test naturally, but we can verify the logic
      // by checking that length increases appropriately
      const data1 = new Uint8Array([1, 2, 3]);
      const hash1 = await objectWrite(testRepo, data1);

      // Store object with same first 2 chars (same directory)
      // Finding a collision is hard, so we just verify the function works
      const abbrevLen = await objectAbbrev(testRepo, hash1);
      assert.ok(abbrevLen >= 4);
      assert.ok(abbrevLen <= hash1.length);
    });
  });
});
