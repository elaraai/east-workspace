/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Tests for the pending object store: objects held as they are written, read
 * back from what is held, and stored in one ordered batch a repository when
 * they are flushed. Each runs over a real store, the in-memory backend's or a
 * local repository's, behind a wrapper that records what the store is asked.
 */

import { describe, it, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectNotFoundError } from './errors.js';
import { computeHash } from './objects.js';
import { PENDING_BYTES, PendingObjects, withPendingObjects } from './pending-objects.js';
import { InMemoryStorage } from './storage/in-memory/InMemoryStorage.js';
import { LocalStorage } from './storage/local/LocalBackend.js';
import { createTestRepo, gated, removeTestRepo } from './test-helpers.js';
import type { ObjectStore, StorageBackend } from './storage/interfaces.js';

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const text = (data: Uint8Array): string => new TextDecoder().decode(data);

/** One call a store was asked: its method, the repository, and the hashes of
 *  the objects it was given or asked for, in the order given. */
interface Asked {
  method: string;
  repo: string;
  hashes: string[];
}

/** The hashes a call to an object store names: those of the bytes it is
 *  given, or the hashes it is asked for. */
function hashesOf(method: string, given: unknown): string[] {
  if (method === 'write') return [computeHash(given as Uint8Array)];
  if (method === 'writeMany' || method === 'writeOrdered') return (given as Uint8Array[]).map((data) => computeHash(data));
  if (method === 'touch') return [...(given as string[])];
  return typeof given === 'string' && /^[0-9a-f]{64}$/.test(given) ? [given] : [];
}

/**
 * A store that records every call it is asked before it answers it, but the
 * naming of bytes by its own hash, which asks it nothing.
 *
 * @param inner - The store asked
 * @param writeOrdered - What answers an ordered batch in the store's place,
 *   for a store that fails, is slow, or misnames an object
 * @returns The store, and what it was asked, in the order asked
 */
function recorded(inner: ObjectStore, writeOrdered?: ObjectStore['writeOrdered']): { store: ObjectStore; asked: Asked[] } {
  const asked: Asked[] = [];
  const store = new Proxy(inner, {
    get(target, key) {
      const member: unknown = Reflect.get(target, key, target);
      if (typeof member !== 'function' || typeof key !== 'string' || key === 'hash') return member;
      return (...args: unknown[]): unknown => {
        asked.push({ method: key, repo: args[0] as string, hashes: hashesOf(key, args[1]) });
        if (key === 'writeOrdered' && writeOrdered !== undefined) return writeOrdered(args[0] as string, args[1] as Uint8Array[]);
        return Reflect.apply(member, target, args);
      };
    },
  });
  return { store, asked };
}

/** The in-memory backend, with two repositories created. */
async function inMemory(): Promise<{ storage: InMemoryStorage; repo: string; other: string }> {
  const storage = new InMemoryStorage();
  await storage.repos.create('created');
  await storage.repos.create('other');
  return { storage, repo: 'created', other: 'other' };
}

/** A local repository, removed when the test ends. */
function local(t: TestContext): { storage: StorageBackend; repo: string } {
  const repo = createTestRepo();
  t.after(() => removeTestRepo(repo));
  return { storage: new LocalStorage(), repo };
}

describe('pending objects', () => {
  it('answers a write with its content\'s hash and holds it: read, sized, found and re-referenced from what is held, the store asked nothing', async () => {
    const { storage, repo } = await inMemory();
    const { store, asked } = recorded(storage.objects);
    const pending = new PendingObjects(store);

    const one = await pending.write(repo, bytes('one object'));
    const [two, three] = await pending.writeMany(repo, [bytes('two'), bytes('three')]);
    const [four] = await pending.writeOrdered(repo, [bytes('four')]);
    assert.deepEqual([one, two, three, four], ['one object', 'two', 'three', 'four'].map((value) => computeHash(bytes(value))));

    assert.equal(text(await pending.read(repo, one)), 'one object');
    assert.equal(text(await pending.readRange(repo, one, 4, 3)), 'obj');
    assert.equal(text(await pending.readRange(repo, one, 4, 100)), 'object', 'a range is short only at the object\'s end');
    assert.deepEqual(await pending.stat(repo, three!), { size: 5 });
    assert.equal(await pending.exists(repo, four!), true);
    assert.deepEqual(await pending.touch(repo, [one, two!, four!]), [true, true, true]);
    assert.deepEqual(asked, [], 'the store was asked nothing');
    assert.equal(await storage.objects.exists(repo, one), false, 'and holds nothing');
    assert.equal(pending.placement, storage.objects.placement);
  });

  it('holds its own copy of what it is written', async () => {
    const { storage, repo } = await inMemory();
    const pending = new PendingObjects(storage.objects);

    // A writer may reuse its buffer once a write has answered
    const buffer = bytes('as written');
    const hash = await pending.write(repo, buffer);
    buffer.fill(0);
    assert.equal(text(await pending.read(repo, hash)), 'as written');
    await pending.flush();
    assert.equal(text(await storage.objects.read(repo, hash)), 'as written', 'what is stored is what was written');
  });

  it('holds its own copy of a Buffer it is written, whose slice would share the writer\'s memory', async () => {
    const { storage, repo } = await inMemory();
    const { store, asked } = recorded(storage.objects);
    const given: Uint8Array[] = [];
    const pending = new PendingObjects(new Proxy(store, {
      get(target, key) {
        if (key !== 'writeOrdered') return Reflect.get(target, key, target) as unknown;
        // The bytes the store is given, as they are when it is given them
        return (r: string, objects: readonly Uint8Array[]) => {
          given.push(...objects.map((data) => Uint8Array.from(data)));
          return target.writeOrdered(r, objects);
        };
      },
    }));

    // A Node Buffer is a Uint8Array whose `slice` answers a view of its
    // memory, not a copy: one in a batch, one written alone
    const [alone, batched] = [Buffer.from('written from a Buffer'), Buffer.from('a Buffer in a batch')];
    const hash = await pending.write(repo, alone);
    const [other] = await pending.writeMany(repo, [batched]);
    assert.deepEqual([hash, other], [computeHash(bytes('written from a Buffer')), computeHash(bytes('a Buffer in a batch'))]);
    alone.fill(0);
    batched.fill(0);

    assert.equal(text(await pending.read(repo, hash)), 'written from a Buffer', 'a read answers what was written');
    assert.equal(text(await pending.readRange(repo, other!, 2, 6)), 'Buffer');
    await pending.flush();
    assert.deepEqual(asked, [{ method: 'writeOrdered', repo, hashes: [hash, other] }], 'the store is given objects of the hashes they were written under');
    assert.deepEqual(given.map(text), ['written from a Buffer', 'a Buffer in a batch'], 'the store is given the bytes written');
    assert.equal(text(await storage.objects.read(repo, hash)), 'written from a Buffer', 'and holds them');
    assert.equal(text(await pending.read(repo, other!)), 'a Buffer in a batch');
  });

  it('asks the store for what it does not hold, in the order asked', async () => {
    const { storage, repo, other } = await inMemory();
    const { store, asked } = recorded(storage.objects);
    const pending = new PendingObjects(store);
    const stored = await storage.objects.write(repo, bytes('stored already'));
    const held = await pending.write(repo, bytes('held'));
    const missing = computeHash(bytes('never written'));

    assert.equal(text(await pending.read(repo, stored)), 'stored already');
    assert.equal(text(await pending.readRange(repo, stored, 0, 6)), 'stored');
    assert.deepEqual(await pending.stat(repo, stored), { size: 14 });
    assert.equal(await pending.exists(repo, stored), true);
    assert.equal(await pending.exists(repo, missing), false);
    await assert.rejects(pending.read(repo, missing), ObjectNotFoundError);
    // A batch is answered in the order asked: what is held from what is held,
    // the rest by the store, in one call
    assert.deepEqual(await pending.touch(repo, [missing, held, stored]), [false, true, true]);
    // An object held for one repository is not another's
    assert.equal(await pending.exists(other, held), false);
    assert.deepEqual(asked, [
      { method: 'read', repo, hashes: [stored] },
      { method: 'readRange', repo, hashes: [stored] },
      { method: 'stat', repo, hashes: [stored] },
      { method: 'exists', repo, hashes: [stored] },
      { method: 'exists', repo, hashes: [missing] },
      { method: 'read', repo, hashes: [missing] },
      { method: 'touch', repo, hashes: [missing, stored] },
      { method: 'exists', repo: other, hashes: [held] },
    ]);
  });

  it('answers a touch by what it held as it was asked, whatever is flushed or written while the store answers', async () => {
    const { storage, repo } = await inMemory();
    const asked = gated<readonly string[]>();
    const answer = gated<void>();
    // A store whose touch answers only once the test has gone on
    const pending = new PendingObjects(new Proxy(storage.objects, {
      get(target, key) {
        if (key !== 'touch') return Reflect.get(target, key, target) as unknown;
        return async (r: string, hashes: readonly string[]) => {
          asked.open(hashes);
          await answer.opened;
          return target.touch(r, hashes);
        };
      },
    }));
    const held = await pending.write(repo, bytes('held as the touch is asked'));
    const stored = await storage.objects.write(repo, bytes('stored already'));
    const later = bytes('written while the store answers');

    const touching = pending.touch(repo, [held, computeHash(later), stored]);
    assert.deepEqual(await asked.opened, [computeHash(later), stored], 'the store is asked for what is not held');
    // While the store answers, what was held is stored, and an object the
    // store was asked for is written, and held
    await pending.flush();
    assert.equal(await storage.objects.exists(repo, held), true);
    await pending.write(repo, later);
    answer.open();

    // Each answer is the one for its object: held when asked, then the
    // store's for each object it was asked for, in the order asked
    assert.deepEqual(await touching, [true, false, true]);
  });

  it('names what it holds by its store\'s own hash, asked once an object, and answers that hash as its own', async (t) => {
    const { storage, repo } = await inMemory();

    // A store that tells each bytes its hash is asked to name, and names them
    // as `nameBy` does: by the in-memory store's own hash, until the test
    // gives it another digest
    const named: string[] = [];
    let nameBy = (data: Uint8Array): string => storage.objects.hash(data);
    const pending = new PendingObjects(new Proxy(storage.objects, {
      get(target, key) {
        if (key !== 'hash') return Reflect.get(target, key, target) as unknown;
        return (data: Uint8Array): string => {
          named.push(text(data));
          return nameBy(data);
        };
      },
    }));
    const one = await pending.write(repo, bytes('one'));
    const [two, three] = await pending.writeMany(repo, [bytes('two'), bytes('three')]);
    const [four] = await pending.writeOrdered(repo, [bytes('four')]);
    assert.deepEqual(named, ['one', 'two', 'three', 'four'], 'each object held is named by the store\'s hash, once');
    assert.deepEqual([one, two, three, four], ['one', 'two', 'three', 'four'].map((value) => computeHash(bytes(value))));
    assert.equal(pending.hash(bytes('five')), computeHash(bytes('five')), 'its own hash is the store\'s');
    assert.deepEqual(named.slice(4), ['five'], 'which it asks the store for');
    await pending.flush();
    assert.equal(text(await storage.objects.read(repo, one)), 'one', 'and stored under that name');

    // Named by the store's answer, whatever it is: held and read under it,
    // until a flush finds the store's writes name the bytes otherwise
    nameBy = (data) => computeHash(bytes(`another digest of ${text(data)}`));
    const six = await pending.write(repo, bytes('six'));
    assert.equal(six, nameBy(bytes('six')));
    assert.equal(pending.hash(bytes('six')), six);
    assert.equal(text(await pending.read(repo, six)), 'six');
    await assert.rejects(pending.flush(), { message: `the store named an object ${computeHash(bytes('six'))}, whose content's hash is ${six}` });

    // The local store's own is Node's, whose digest is the portable one's
    const onDisk = local(t);
    const onLocal = new PendingObjects(onDisk.storage.objects);
    assert.equal(onLocal.hash(bytes('one')), one);
    assert.equal(await onLocal.write(onDisk.repo, bytes('one')), one);
    await onLocal.flush();
    assert.equal(text(await onDisk.storage.objects.read(onDisk.repo, one)), 'one');
  });

  it('stores what it holds in one ordered batch a repository, in the order written, each object once', async () => {
    const { storage, repo, other } = await inMemory();
    const { store, asked } = recorded(storage.objects);
    const pending = new PendingObjects(store);

    // Written as a write makes them: each once it has the hashes of those it
    // names
    const segments = [bytes('a segment'), bytes('another segment')];
    const [first, second] = await pending.writeMany(repo, segments);
    const manifest = await pending.write(repo, bytes(`a manifest naming ${first} and ${second}`));
    await pending.write(repo, segments[0]!);
    const elsewhere = await pending.write(other, bytes('another repository\'s'));
    const [state, commit] = await pending.writeOrdered(repo, [bytes(`a state naming ${manifest}`), bytes('a commit')]);
    assert.deepEqual(asked, [], 'nothing is stored until the flush');

    await pending.flush();
    assert.deepEqual(asked, [
      { method: 'writeOrdered', repo, hashes: [first, second, manifest, state, commit] },
      { method: 'writeOrdered', repo: other, hashes: [elsewhere] },
    ]);
    assert.equal(await storage.objects.count(repo), 5);
    assert.equal(text(await storage.objects.read(repo, manifest)), `a manifest naming ${first} and ${second}`);

    // Flushed, an object is the store's to answer for, and nothing is held
    asked.length = 0;
    await pending.flush();
    assert.equal(text(await pending.read(repo, manifest)), `a manifest naming ${first} and ${second}`);
    assert.deepEqual(asked, [{ method: 'read', repo, hashes: [manifest] }]);
  });

  it('past its bound, stores what it holds before a write answers, in the order written, and goes on holding', async () => {
    const { storage, repo } = await inMemory();
    const { store, asked } = recorded(storage.objects);
    const pending = new PendingObjects(store, { maxBytes: 10 });

    const one = await pending.write(repo, bytes('123456'));
    assert.deepEqual(asked, [], 'within the bound, held');
    const two = await pending.write(repo, bytes('abcdef'));
    assert.deepEqual(asked, [{ method: 'writeOrdered', repo, hashes: [one, two] }], 'past it, stored before the write answers');
    assert.equal(await storage.objects.exists(repo, two), true);

    // What is stored no longer counts against the bound
    const three = await pending.write(repo, bytes('xyz'));
    const batch = await pending.writeMany(repo, [bytes('0123'), bytes('4567'), bytes('89')]);
    assert.deepEqual(asked.slice(1), [{ method: 'writeOrdered', repo, hashes: [three, ...batch] }], 'a batch is stored with what was held before it');
    const last = await pending.writeOrdered(repo, [bytes('last')]);
    assert.equal(asked.length, 2, 'held again');
    await pending.flush();
    assert.deepEqual(asked.slice(2), [{ method: 'writeOrdered', repo, hashes: last }]);
  });

  it('holds 64 MiB unless given another bound, and takes a bound through withPendingObjects', async () => {
    const { storage, repo } = await inMemory();
    assert.equal(PENDING_BYTES, 64 * 1024 * 1024);

    const unbounded = withPendingObjects(storage);
    const held = await unbounded.storage.objects.write(repo, new Uint8Array(1024 * 1024));
    assert.equal(await storage.objects.exists(repo, held), false, 'a megabyte is held');

    const bounded = withPendingObjects(storage, { maxBytes: 0 });
    const stored = await bounded.storage.objects.write(repo, bytes('stored as it is written'));
    assert.equal(await storage.objects.exists(repo, stored), true, 'with no room to hold, a write is stored before it answers');
  });

  it('a flush that fails fails every flush after it, and stores nothing more', async () => {
    const { storage, repo } = await inMemory();
    const { store, asked } = recorded(storage.objects, () => Promise.reject(new Error('the store is down')));
    const pending = new PendingObjects(store, { maxBytes: 16 });

    const first = await pending.write(repo, bytes('first'));
    await assert.rejects(pending.flush(), { message: 'the store is down' });

    // What is written after it is never stored: not by a flush, by a write
    // past the bound, or behind a stream
    const second = await pending.write(repo, bytes('second'));
    await assert.rejects(pending.flush(), { message: 'the store is down' });
    await assert.rejects(pending.write(repo, bytes('a write past the bound')), { message: 'the store is down' });
    async function* chunks(): AsyncIterable<Uint8Array> {
      yield bytes('a stream');
    }
    await assert.rejects(pending.writeStream(repo, chunks()), { message: 'the store is down' });
    await assert.rejects(pending.count(repo), { message: 'the store is down' });

    assert.deepEqual(asked, [{ method: 'writeOrdered', repo, hashes: [first] }], 'the store was asked once');
    assert.deepEqual(await storage.objects.touch(repo, [first, second]), [false, false]);
  });

  it('refuses a store that names an object otherwise than by its content\'s hash', async () => {
    const { storage, repo } = await inMemory();
    const misnamed = computeHash(bytes('misnamed'));
    const { store } = recorded(storage.objects, async (r, objects) =>
      (await storage.objects.writeOrdered(r, objects)).map((hash) => (hash === misnamed ? 'f'.repeat(64) : hash)));
    const pending = new PendingObjects(store);

    await pending.writeMany(repo, [bytes('named well'), bytes('misnamed'), bytes('named well too')]);
    await assert.rejects(pending.flush(), { message: `the store named an object ${'f'.repeat(64)}, whose content's hash is ${misnamed}` });
  });

  it('answers a read of what a flush is storing from what it holds, and stores a later flush after it', async () => {
    const { storage, repo } = await inMemory();
    const stored = gated<void>();
    const { store, asked } = recorded(storage.objects, async (r, objects) => {
      await stored.opened;
      return storage.objects.writeOrdered(r, objects);
    });
    const pending = new PendingObjects(store);

    const first = await pending.write(repo, bytes('first'));
    const flushing = pending.flush();
    // The store does not hold it yet, and it is no longer held to be flushed
    assert.equal(text(await pending.read(repo, first)), 'first');
    assert.deepEqual(await pending.stat(repo, first), { size: 5 });
    assert.deepEqual(await pending.touch(repo, [first]), [true]);

    const second = await pending.write(repo, bytes(`second, naming ${first}`));
    const later = pending.flush();
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(asked, [{ method: 'writeOrdered', repo, hashes: [first] }], 'the later flush waits on the one before it');

    stored.open();
    await Promise.all([flushing, later]);
    assert.deepEqual(asked, [
      { method: 'writeOrdered', repo, hashes: [first] },
      { method: 'writeOrdered', repo, hashes: [second] },
    ]);
    assert.deepEqual(await storage.objects.touch(repo, [first, second]), [true, true]);
  });

  it('stores a stream, a file and an object it places only once what it holds is stored', async (t) => {
    const { storage, repo } = local(t);
    const dir = mkdtempSync(join(tmpdir(), 'e3-pending-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const { store, asked } = recorded(storage.objects);
    const pending = new PendingObjects(store);

    // A stream or a file may be of an object that names what is held
    const segment = await pending.write(repo, bytes('a segment'));
    async function* chunks(): AsyncIterable<Uint8Array> {
      yield bytes('a stream ');
      yield bytes(`naming ${segment}`);
    }
    const streamed = await pending.writeStream(repo, chunks());
    assert.equal(streamed, computeHash(bytes(`a stream naming ${segment}`)));

    const other = await pending.write(repo, bytes('another segment'));
    const delivery = join(dir, 'delivery');
    writeFileSync(delivery, `a file naming ${other}`);
    const adopted = await pending.adoptFile(repo, delivery);
    assert.equal(adopted.hash, computeHash(bytes(`a file naming ${other}`)));

    // An object held is no file to place until it is stored
    const placed = await pending.write(repo, bytes('placed'));
    await pending.materialize(repo, placed, join(dir, 'placed'));
    assert.equal(readFileSync(join(dir, 'placed'), 'utf8'), 'placed');

    // One the store holds is placed with what is held left held
    const last = await pending.write(repo, bytes('held on'));
    await pending.materialize(repo, segment, join(dir, 'segment'), { link: false });
    assert.equal(readFileSync(join(dir, 'segment'), 'utf8'), 'a segment');

    assert.deepEqual(asked, [
      { method: 'writeOrdered', repo, hashes: [segment] },
      { method: 'writeStream', repo, hashes: [] },
      { method: 'writeOrdered', repo, hashes: [other] },
      { method: 'adoptFile', repo, hashes: [] },
      { method: 'writeOrdered', repo, hashes: [placed] },
      { method: 'materialize', repo, hashes: [placed] },
      { method: 'materialize', repo, hashes: [segment] },
    ]);
    assert.equal(await storage.objects.exists(repo, last), false);

    // A listing and a count are of the store, so of everything written
    asked.length = 0;
    assert.equal(await pending.count(repo), 6);
    assert.ok((await pending.list(repo)).includes(last));
    assert.deepEqual(asked.map(({ method }) => method), ['writeOrdered', 'count', 'list']);
  });

  it('is a backend whose every other store is the backend\'s own', async () => {
    const { storage, repo } = await inMemory();
    const { storage: through, pending } = withPendingObjects(storage);

    assert.equal(through.objects, pending);
    for (const store of ['upgrades', 'refs', 'locks', 'logs', 'repos', 'datasets', 'calls', 'loads'] as const) {
      assert.equal(through[store], storage[store], store);
    }
    const hash = await through.objects.write(repo, bytes('held until flushed'));
    assert.equal(await storage.objects.exists(repo, hash), false);
    await pending.flush();
    assert.equal(text(await storage.objects.read(repo, hash)), 'held until flushed');
  });
});
