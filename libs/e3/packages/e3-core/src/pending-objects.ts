/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Objects held until the write that makes them is ready to name them.
 *
 * A write that makes many objects before a ref names any of them — a record's
 * mutation: the segments its delta touches, each target's manifest, the state
 * and the commit — makes each once it has the hashes of those it names, in
 * waves, and a wave is stored before the next names it. Against a store whose
 * writes are requests, every wave waits on the store: a mutation that touches
 * six targets waits a dozen times or more, one after another, for objects
 * nothing reads until its ref is written.
 *
 * Here the objects are held instead, each named by its content's hash as it is
 * written, and read back from what is held. The write goes on at once, and
 * every object it made is stored in one batch, in the order written, before the
 * ref that names them is: {@link PendingObjects.flush}. An object is written
 * only once those it names are, so the order written puts each after those it
 * names, which is the order {@link ObjectStore.writeOrdered} takes.
 *
 * Nothing is stored until the flush, so nothing held is visible to another
 * process: a unit that must read an object — a program's task and its
 * arguments — has it written to the store itself, never here. A write that
 * ends without naming what it made — it lost its place to another, or it
 * failed — flushes nothing and lets its pending objects go: the store never
 * holds them.
 *
 * @packageDocumentation
 */

import { computeHash } from './objects.js';
import type { ObjectStore, StorageBackend } from './storage/interfaces.js';

/**
 * The most bytes held before they are stored, unless a caller gives another
 * bound: past it, what is held is stored while the write goes on, in the order
 * written, so a write of any size holds a bounded amount.
 */
export const PENDING_BYTES = 64 * 1024 * 1024;

/** How a {@link PendingObjects} holds what is written to it. */
export interface PendingObjectsOptions {
  /** The most bytes held before they are stored: {@link PENDING_BYTES} when
   *  absent */
  readonly maxBytes?: number;
}

/**
 * An object store that holds what is written to it until it is flushed.
 *
 * @remarks
 * A write answers the object's hash and holds its bytes, a copy of them: a
 * caller may reuse the buffer it wrote from once its write has answered, as it
 * may with a store that has the bytes by then, and what is held is then counted
 * by its own size, whatever buffer it was a part of. A read, a size or a touch
 * of an object held is answered from what is held; any other goes to the store.
 * What a write cannot hold — a stream, a file — is stored once everything held
 * is, so it never reaches the store before an object it may name.
 *
 * Past its bound on the bytes held ({@link PendingObjectsOptions.maxBytes}), a
 * write stores what is held before it answers, in the order written: those
 * objects are in the store whether or not the write that made them goes on to
 * name them, as the objects of a write that stores as it goes are.
 */
export class PendingObjects implements ObjectStore {
  /** repo -> hash -> bytes, in the order written */
  private held = new Map<string, Map<string, Uint8Array>>();
  /** What a flush under way is storing, read until it is stored */
  private readonly storing = new Map<string, Map<string, Uint8Array>>();
  private heldBytes = 0;
  private readonly maxBytes: number;
  /** The flushes begun, one after another: an object is never stored before one written before it */
  private flushed: Promise<void> = Promise.resolve();

  /**
   * @param store - The store the objects are stored in, once flushed
   * @param options - The bound on the bytes held
   */
  constructor(private readonly store: ObjectStore, options: PendingObjectsOptions = {}) {
    this.maxBytes = options.maxBytes ?? PENDING_BYTES;
  }

  get placement(): 'link' | 'download' {
    return this.store.placement;
  }

  /** The object held under a hash, or `undefined` when none is. */
  private find(repo: string, hash: string): Uint8Array | undefined {
    return this.held.get(repo)?.get(hash) ?? this.storing.get(repo)?.get(hash);
  }

  /** Holds objects, in the order given, and answers their hashes. */
  private hold(repo: string, objects: readonly Uint8Array[]): string[] {
    let of = this.held.get(repo);
    if (of === undefined) {
      of = new Map();
      this.held.set(repo, of);
    }
    const hashes: string[] = [];
    for (const data of objects) {
      const hash = computeHash(data);
      hashes.push(hash);
      if (of.has(hash)) continue;
      // A copy that shares no memory with the caller's: `slice` would answer a
      // view of a Node `Buffer`'s memory, which the caller may write again
      of.set(hash, new Uint8Array(data));
      this.heldBytes += data.length;
    }
    return hashes;
  }

  /**
   * Stores every object held, in the order written, in one batch a repository
   * ({@link ObjectStore.writeOrdered}), and answers once the store holds them
   * all: what a write does before it writes the ref that names them.
   *
   * @remarks
   * Flushes run one after another, so an object is never stored before one
   * written before it, whichever flush took each. A flush with nothing held
   * answers once the flushes before it have.
   *
   * @returns Once the store holds every object written before the call
   * @throws What the store throws, and an `Error` when the store names an
   *   object otherwise than by its content's hash. Nothing more is stored
   *   once a flush has failed: every later flush fails as it did.
   */
  flush(): Promise<void> {
    const taken = this.held;
    this.held = new Map();
    this.heldBytes = 0;
    for (const [repo, objects] of taken) {
      let of = this.storing.get(repo);
      if (of === undefined) {
        of = new Map();
        this.storing.set(repo, of);
      }
      for (const [hash, data] of objects) of.set(hash, data);
    }
    this.flushed = this.flushed.then(async () => {
      for (const [repo, objects] of taken) {
        if (objects.size === 0) continue;
        const stored = await this.store.writeOrdered(repo, [...objects.values()]);
        // Each was named here by its content's hash before it was stored: a
        // store that names one otherwise holds nothing under the name given
        for (const [i, hash] of [...objects.keys()].entries()) {
          if (stored[i] !== hash) throw new Error(`the store named an object ${stored[i]}, whose content's hash is ${hash}`);
        }
        const of = this.storing.get(repo);
        for (const hash of objects.keys()) of?.delete(hash);
      }
    });
    return this.flushed;
  }

  async write(repo: string, data: Uint8Array): Promise<string> {
    const [hash] = this.hold(repo, [data]);
    if (this.heldBytes > this.maxBytes) await this.flush();
    return hash!;
  }

  async writeMany(repo: string, objects: readonly Uint8Array[]): Promise<string[]> {
    const hashes = this.hold(repo, objects);
    if (this.heldBytes > this.maxBytes) await this.flush();
    return hashes;
  }

  /** Holds the objects in the order given, which is the order they are stored
   *  in. */
  async writeOrdered(repo: string, objects: readonly Uint8Array[]): Promise<string[]> {
    return this.writeMany(repo, objects);
  }

  async writeStream(repo: string, stream: AsyncIterable<Uint8Array>): Promise<string> {
    await this.flush();
    return this.store.writeStream(repo, stream);
  }

  async adoptFile(repo: string, file: string, hash?: string): Promise<{ hash: string; size: number }> {
    await this.flush();
    return this.store.adoptFile(repo, file, hash);
  }

  async touch(repo: string, hashes: readonly string[]): Promise<boolean[]> {
    // An object held is written, and so re-referenced, when it is stored
    const stored = hashes.filter((hash) => this.find(repo, hash) === undefined);
    const touched = stored.length === 0 ? [] : await this.store.touch(repo, stored);
    let at = 0;
    return hashes.map((hash) => (this.find(repo, hash) !== undefined ? true : touched[at++]!));
  }

  async read(repo: string, hash: string): Promise<Uint8Array> {
    return this.find(repo, hash) ?? this.store.read(repo, hash);
  }

  async readRange(repo: string, hash: string, offset: number, length: number): Promise<Uint8Array> {
    const held = this.find(repo, hash);
    return held === undefined ? this.store.readRange(repo, hash, offset, length) : held.subarray(offset, offset + length);
  }

  async materialize(repo: string, hash: string, destPath: string, options?: { link?: boolean }): Promise<void> {
    if (this.find(repo, hash) !== undefined) await this.flush();
    return this.store.materialize(repo, hash, destPath, options);
  }

  async exists(repo: string, hash: string): Promise<boolean> {
    return this.find(repo, hash) !== undefined || this.store.exists(repo, hash);
  }

  async stat(repo: string, hash: string): Promise<{ size: number }> {
    const held = this.find(repo, hash);
    return held === undefined ? this.store.stat(repo, hash) : { size: held.length };
  }

  async list(repo: string): Promise<string[]> {
    await this.flush();
    return this.store.list(repo);
  }

  async count(repo: string): Promise<number> {
    await this.flush();
    return this.store.count(repo);
  }
}

/**
 * A backend whose objects are held until they are flushed, over a backend:
 * every other store is the backend's own.
 *
 * @remarks
 * What is decoded from an object read through it is kept as the backend's own
 * is (`storageMemoKey` goes by the backend's repository store), so a write
 * through it reads no package, record or manifest the backend's readers have
 * read.
 *
 * @param storage - The backend
 * @param options - The bound on the bytes held
 * @returns The backend to write through, and its pending objects, to flush
 */
export function withPendingObjects(storage: StorageBackend, options?: PendingObjectsOptions): { storage: StorageBackend; pending: PendingObjects } {
  const pending = new PendingObjects(storage.objects, options);
  return {
    storage: {
      upgrades: storage.upgrades,
      objects: pending,
      refs: storage.refs,
      locks: storage.locks,
      logs: storage.logs,
      repos: storage.repos,
      datasets: storage.datasets,
      calls: storage.calls,
      loads: storage.loads,
      runStates: (repo) => storage.runStates(repo),
      validateRepository: (repo) => storage.validateRepository(repo),
    },
    pending,
  };
}
