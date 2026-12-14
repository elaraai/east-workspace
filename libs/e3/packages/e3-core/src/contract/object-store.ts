/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The object store's contract: what any backend's content-addressed objects
 * do.
 */

import { describe, it, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectNotFoundError } from '../errors.js';
import { computeHash } from '../objects.js';
import { MALFORMED_HASHES, hashRefusal } from './malformed.js';
import type { BackendSetup } from './setup.js';

/** A directory for a test's own files, removed when the test ends. */
function scratch(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'e3-contract-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const text = (data: Uint8Array): string => new TextDecoder().decode(data);

/**
 * Registers the object store's contract suite over a backend.
 *
 * @param setup - Makes a fresh backend and a repository in it for each test
 */
export function objectStoreTests(setup: BackendSetup): void {
  describe('the object store', () => {
    it('keeps an object under the SHA-256 of its bytes, once however often it is written', async (t) => {
      const { storage, repo } = await setup(t);
      const data = bytes('an object');
      const before = await storage.objects.count(repo);

      const hash = await storage.objects.write(repo, data);
      assert.equal(hash, computeHash(data));
      assert.equal(await storage.objects.write(repo, data), hash);
      assert.equal(text(await storage.objects.read(repo, hash)), 'an object');
      assert.equal(await storage.objects.exists(repo, hash), true);
      assert.deepEqual(await storage.objects.stat(repo, hash), { size: data.length });
      assert.equal(await storage.objects.count(repo), before + 1);
      assert.ok((await storage.objects.list(repo)).includes(hash));
    });

    it('writes a batch of objects as it writes each, and answers their hashes in the order given', async (t) => {
      const { storage, repo } = await setup(t);
      const held = await storage.objects.write(repo, bytes('held already'));
      const before = await storage.objects.count(repo);

      const batch = ['one', 'held already', 'two', 'one'].map(bytes);
      const hashes = await storage.objects.writeMany(repo, batch);
      assert.deepEqual(hashes, batch.map((data) => computeHash(data)));
      assert.equal(hashes[1], held);
      assert.deepEqual(await Promise.all(hashes.map(async (hash) => text(await storage.objects.read(repo, hash)))), ['one', 'held already', 'two', 'one']);
      assert.equal(await storage.objects.count(repo), before + 2, 'an object given twice, or held, is stored once');
      assert.deepEqual(await storage.objects.writeMany(repo, []), []);
    });

    it('re-references the objects of a batch it holds, as a write of each does', async (t) => {
      const { storage, repo } = await setup(t);
      const start = Date.now();
      const held = await storage.objects.write(repo, bytes('held'));
      assert.deepEqual(await storage.repos.gcNoteUnreachable(repo, [held], start), [start]);
      await storage.objects.writeMany(repo, [bytes('new'), bytes('held')]);
      assert.deepEqual(await storage.repos.gcNoteUnreachable(repo, [held], start + 1), [start + 1], 'the write cleared the note');
    });

    it('writes an ordered batch, each object given after those it names, as it writes each, and answers their hashes in the order given', async (t) => {
      const { storage, repo } = await setup(t);
      const held = await storage.objects.write(repo, bytes('held already'));
      const before = await storage.objects.count(repo);

      // Each names what is given before it, as a manifest names its segments
      // and a commit its state: a leaf, an object the store holds, a branch
      // naming the leaf, the leaf again, and a root naming the branch and the
      // held object.
      const leaf = bytes('a leaf');
      const branch = bytes(`a branch naming ${computeHash(leaf)}`);
      const root = bytes(`a root naming ${computeHash(branch)} and ${held}`);
      const batch = [leaf, bytes('held already'), branch, leaf, root];
      const hashes = await storage.objects.writeOrdered(repo, batch);
      assert.deepEqual(hashes, batch.map((data) => computeHash(data)));
      assert.equal(hashes[1], held);
      assert.deepEqual(await Promise.all(hashes.map(async (hash) => text(await storage.objects.read(repo, hash)))), batch.map(text));
      assert.equal(await storage.objects.count(repo), before + 3, 'an object given twice, or held, is stored once');
      assert.deepEqual(await storage.objects.writeOrdered(repo, []), []);
      assert.equal(await storage.objects.count(repo), before + 3, 'an empty batch stores nothing');
    });

    it('stores an ordered batch of more objects than it writes at once, every one of them', async (t) => {
      const { storage, repo } = await setup(t);
      const before = await storage.objects.count(repo);

      // A chain: each object names the one before it, so the order given is
      // the only order that stores none before what it names.
      const batch: Uint8Array[] = [];
      for (let i = 0; i < 100; i++) {
        batch.push(bytes(i === 0 ? 'the first of a chain' : `link ${i}, naming ${computeHash(batch[i - 1]!)}`));
      }
      const hashes = await storage.objects.writeOrdered(repo, batch);
      assert.deepEqual(hashes, batch.map((data) => computeHash(data)));
      assert.equal(await storage.objects.count(repo), before + 100);
      assert.deepEqual(await storage.objects.touch(repo, hashes), hashes.map(() => true));
      assert.equal(text(await storage.objects.read(repo, hashes[99]!)), text(batch[99]!));
    });

    it('re-references the objects of an ordered batch it holds, as a write of each does', async (t) => {
      const { storage, repo } = await setup(t);
      const start = Date.now();
      const held = await storage.objects.write(repo, bytes('held'));
      assert.deepEqual(await storage.repos.gcNoteUnreachable(repo, [held], start), [start]);
      await storage.objects.writeOrdered(repo, [bytes('new'), bytes('held')]);
      assert.deepEqual(await storage.repos.gcNoteUnreachable(repo, [held], start + 1), [start + 1], 'the write cleared the note');
    });

    it('shows no reader beside an ordered batch an object of it without those given before it', async (t) => {
      const { storage, repo } = await setup(t);

      // A chain of objects of a few KiB, each naming the one before it, so a
      // store that writes some at once has work in flight to be seen through
      const chain: Uint8Array[] = [];
      for (let i = 0; i < 64; i++) {
        const before = i === 0 ? 'nothing' : computeHash(chain[i - 1]!);
        chain.push(bytes(`link ${i}, naming ${before} `.padEnd(3 * 1024, '.')));
      }
      const hashes = chain.map((data) => computeHash(data));

      // A reader beside the write asks for the objects from the last given to
      // the first, one after another. Objects only appear while the batch is
      // written and nothing deletes one, so an object found stays found: when
      // a later object is found and an earlier one, asked after it, is not,
      // the earlier one was absent when the later one was found, and the store
      // held an object of the batch without one given before it.
      const observe = async (): Promise<string | undefined> => {
        let found: number | undefined;
        for (let i = hashes.length - 1; i >= 0; i--) {
          const present = await storage.objects.exists(repo, hashes[i]!);
          if (present) found ??= i;
          else if (found !== undefined) return `object ${found} was held without object ${i}, given before it`;
        }
        return undefined;
      };

      const writing = storage.objects.writeOrdered(repo, chain);
      let settled = false;
      const ended = writing.then(() => { settled = true; }, () => { settled = true; });
      const seen: string[] = [];
      let observations = 0;
      while (!settled) {
        const seenNow = await observe();
        if (seenNow !== undefined) seen.push(seenNow);
        observations++;
        // A macrotask, so a store whose work is I/O makes progress between
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
      await ended;

      assert.deepEqual(await writing, hashes);
      assert.deepEqual(seen, [], `in ${observations} observations beside the write`);
      assert.equal(await observe(), undefined);
      assert.deepEqual(await storage.objects.touch(repo, hashes), hashes.map(() => true), 'every object is held once the write has ended');
    });

    it('names bytes by its own hash, at once, as the portable hash and its writes name them', async (t) => {
      const { storage, repo } = await setup(t);
      const objects = storage.objects;

      // Empty, small, and a mebibyte of bytes that differ along it. The hash
      // answers a string, not a promise, so it is compared as it answers.
      const large = new Uint8Array(1024 * 1024);
      for (let i = 0; i < large.length; i++) large[i] = (i * 31 + (i >>> 8)) & 0xff;
      for (const data of [new Uint8Array(0), bytes('a small object'), large]) {
        assert.equal(objects.hash(data), computeHash(data), `${data.length} bytes`);
        assert.equal(await objects.write(repo, data), objects.hash(data));
      }
    });

    it('writes a stream of chunks as the object of their bytes', async (t) => {
      const { storage, repo } = await setup(t);
      async function* chunks(): AsyncIterable<Uint8Array> {
        yield bytes('one, ');
        yield bytes('two, ');
        yield bytes('three');
      }
      const hash = await storage.objects.writeStream(repo, chunks());
      assert.equal(hash, computeHash(bytes('one, two, three')));
      assert.equal(text(await storage.objects.read(repo, hash)), 'one, two, three');
    });

    it('reads a range of an object, short only at its end', async (t) => {
      const { storage, repo } = await setup(t);
      const hash = await storage.objects.write(repo, bytes('0123456789'));
      assert.equal(text(await storage.objects.readRange(repo, hash, 2, 3)), '234');
      assert.equal(text(await storage.objects.readRange(repo, hash, 7, 10)), '789');
    });

    it('refuses to read, size or place an object it does not hold', async (t) => {
      const { storage, repo } = await setup(t);
      const missing = computeHash(bytes('never written'));
      assert.equal(await storage.objects.exists(repo, missing), false);
      await assert.rejects(storage.objects.read(repo, missing), ObjectNotFoundError);
      await assert.rejects(storage.objects.readRange(repo, missing, 0, 1), ObjectNotFoundError);
      await assert.rejects(storage.objects.stat(repo, missing), ObjectNotFoundError);
      await assert.rejects(storage.objects.materialize(repo, missing, join(scratch(t), 'placed')), ObjectNotFoundError);
    });

    it('adopts a file as the object of its bytes, and refuses one that does not hash as promised', async (t) => {
      const { storage, repo } = await setup(t);
      const dir = scratch(t);
      const delivery = join(dir, 'delivery');
      writeFileSync(delivery, 'a delivery');
      const adopted = await storage.objects.adoptFile(repo, delivery);
      assert.deepEqual(adopted, { hash: computeHash(bytes('a delivery')), size: 10 });
      assert.equal(text(await storage.objects.read(repo, adopted.hash)), 'a delivery');

      const other = join(dir, 'other');
      writeFileSync(other, 'not the promised bytes');
      const promised = computeHash(bytes('the promised bytes'));
      await assert.rejects(storage.objects.adoptFile(repo, other, promised));
      assert.equal(await storage.objects.exists(repo, promised), false, 'nothing is stored under the promised hash');
      assert.equal(readFileSync(other, 'utf8'), 'not the promised bytes', 'the file is left as it was');
    });

    it('re-references the objects it holds in a batch, leaving their bytes, and answers false for those it does not, in order', async (t) => {
      const { storage, repo } = await setup(t);
      const hash = await storage.objects.write(repo, bytes('touched'));
      const other = await storage.objects.write(repo, bytes('touched too'));
      const missing = computeHash(bytes('never written'));
      assert.deepEqual(await storage.objects.touch(repo, [hash]), [true]);
      assert.deepEqual(await storage.objects.touch(repo, [missing, hash, other, missing]), [false, true, true, false]);
      assert.deepEqual(await storage.objects.touch(repo, []), []);
      assert.equal(text(await storage.objects.read(repo, hash)), 'touched');
      assert.equal(text(await storage.objects.read(repo, other)), 'touched too');
    });

    it('refuses a hash that is not a SHA-256 in lowercase hex, naming it, before it reads or writes anything', async (t) => {
      const { storage, repo } = await setup(t);
      const dir = scratch(t);
      const start = Date.now();
      const held = await storage.objects.write(repo, bytes('held'));
      // A touch of the held object clears this note: a batch that touched it
      // before refusing would leave none.
      assert.deepEqual(await storage.repos.gcNoteUnreachable(repo, [held], start), [start]);

      for (const malformed of MALFORMED_HASHES) {
        const refused = hashRefusal('object hash', malformed);
        await assert.rejects(storage.objects.read(repo, malformed), refused);
        await assert.rejects(storage.objects.readRange(repo, malformed, 0, 1), refused);
        await assert.rejects(storage.objects.exists(repo, malformed), refused);
        await assert.rejects(storage.objects.stat(repo, malformed), refused);
        await assert.rejects(storage.objects.materialize(repo, malformed, join(dir, 'placed')), refused);
        await assert.rejects(storage.objects.touch(repo, [held, malformed]), refused);
        // Refused before the file is looked at: there is none
        await assert.rejects(storage.objects.adoptFile(repo, join(dir, 'no such file'), malformed), refused);
      }

      assert.deepEqual(await storage.objects.list(repo), [held], 'nothing is written');
      assert.equal(existsSync(join(dir, 'placed')), false, 'nothing is placed');
      assert.deepEqual(await storage.repos.gcNoteUnreachable(repo, [held], start + 1), [start], 'a batch naming one touches none of it');
      assert.deepEqual(await storage.objects.touch(repo, [held]), [true]);
      assert.deepEqual(await storage.repos.gcNoteUnreachable(repo, [held], start + 2), [start + 2], 'as a touch of it alone does');
    });

    it('places an object\'s bytes at a path, shared or copied', async (t) => {
      const { storage, repo } = await setup(t);
      const dir = scratch(t);
      const hash = await storage.objects.write(repo, bytes('placed'));
      await storage.objects.materialize(repo, hash, join(dir, 'shared'));
      await storage.objects.materialize(repo, hash, join(dir, 'copied'), { link: false });
      assert.equal(readFileSync(join(dir, 'shared'), 'utf8'), 'placed');
      assert.equal(readFileSync(join(dir, 'copied'), 'utf8'), 'placed');
    });
  });
}
