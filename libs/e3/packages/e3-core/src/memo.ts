/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A bounded memo of what an object decodes to, by the repository that holds
 * it and its hash.
 *
 * @remarks
 * An object's hash fixes its bytes, so what the bytes decode to never goes
 * stale: a package object or a task object read once is the same however
 * often it is read again. A repository's objects are kept apart from another's ({@link storageMemoKey}),
 * so an object one repository holds is read from the store when another first
 * names it, and refused there when that one does not hold it. The memo holds at
 * most `kept` entries, the least recently used going first, so a process that
 * reads many packages holds a bounded few. What it holds is shared by every
 * reader, so a reader never changes what it is given.
 *
 * @packageDocumentation
 */

import type { StorageBackend } from './storage/interfaces.js';

/**
 * A bounded memo by key.
 *
 * @typeParam T - What an object decodes to
 */
export interface HashMemo<T> {
  /**
   * What the object decodes to, if the memo holds it.
   *
   * @param key - The object's key ({@link storageMemoKey})
   * @returns The decoded object, or `undefined` when the memo does not hold it
   */
  get(key: string): T | undefined;
  /**
   * Keeps what an object decodes to, the least recently used entry going once
   * the memo is full.
   *
   * @param key - The object's key ({@link storageMemoKey})
   * @param value - What it decodes to
   */
  set(key: string, value: T): void;
  /** Forgets everything: for a test that counts reads. */
  clear(): void;
}

/** Weak identity assigned to each storage backend so distinct backends never share memoized keys. */
const storageIds = new WeakMap<object, number>();
let nextStorageId = 0;

/**
 * A stable numeric identity for a storage backend without retaining it.
 *
 * Uses `storage.repos` when present so thin instrumentation wrappers around
 * `storage.objects`/`refs`/`datasets` share the underlying backend's memo,
 * while distinct backend instances remain strictly isolated.
 *
 * @param storage - Storage backend object
 * @returns Numeric identifier unique to `storage`'s underlying backend within this process
 */
export function storageIdOf(storage: object): number {
  const anchor = (storage as { repos?: object }).repos;
  const target = anchor !== undefined && typeof anchor === 'object' && anchor !== null ? anchor : storage;
  let id = storageIds.get(target);
  if (id === undefined) {
    id = nextStorageId++;
    storageIds.set(target, id);
  }
  return id;
}

/**
 * The key an object is kept under: its repository and its hash, so a
 * repository that does not hold an object another does is never answered it.
 *
 * @param repo - Repository identifier
 * @param hash - The object's hash
 * @returns The key
 */
export function memoKey(repo: string, hash: string): string {
  return `${repo}\n${hash}`;
}

/**
 * A memo key scoped by storage backend, repository, and one or more additional
 * immutable key parts, preventing cross-backend and cross-repository leakage.
 *
 * @param storage - Storage backend object
 * @param repo - Repository identifier
 * @param parts - Additional immutable key segments (hashes, index names, etc.)
 * @returns The composite memo key
 */
export function storageMemoKey(storage: object, repo: string, ...parts: string[]): string {
  return `${storageIdOf(storage)}\u0000${repo}\u0000${parts.join('\u0000')}`;
}

/**
 * Makes an LRU memo that keeps at most `kept` decoded objects.
 *
 * @param kept - How many entries it keeps; past that the least recently used goes first
 * @returns The memo
 */
export function hashMemo<T>(kept: number): HashMemo<T> {
  const held = new Map<string, T>();
  return {
    get(key) {
      const value = held.get(key);
      if (value !== undefined) {
        held.delete(key);
        held.set(key, value);
      }
      return value;
    },
    set(key, value) {
      if (kept <= 0) return;
      if (held.has(key)) {
        held.delete(key);
        held.set(key, value);
        return;
      }
      if (held.size >= kept) held.delete(held.keys().next().value!);
      held.set(key, value);
    },
    clear() {
      held.clear();
    },
  };
}

/** The most of one kind of object {@link keptObject} keeps. */
const OBJECTS_KEPT = 64;

/** Objects a record write decodes by their hash, by the decoder that decodes
 *  them, then by the repository and the hash, the least recently used first. */
const keptObjects = new WeakMap<(bytes: Uint8Array) => unknown, Map<string, unknown>>();

/**
 * An object a record write reads by its hash — a package's, a record's, a
 * mutation's — decoded, and kept: its hash names its content, so it is the
 * same object every time, and a write in a process that has made one reads
 * none of them again (#1573). The {@link OBJECTS_KEPT} most recently used of
 * each kind are kept.
 *
 * @remarks
 * What it returns is every caller's: read it, and never change it. What is
 * handed on out of e3-core is a copy (`resolveRecord`).
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param hash - The object's hash
 * @param decode - Its decoder
 * @returns The object, decoded
 * @internal
 */
export async function keptObject<T>(storage: StorageBackend, repo: string, hash: string, decode: (bytes: Uint8Array) => T): Promise<T> {
  let kept = keptObjects.get(decode) as Map<string, T> | undefined;
  if (kept === undefined) {
    kept = new Map();
    keptObjects.set(decode, kept);
  }
  const key = storageMemoKey(storage, repo, hash);
  const held = kept.get(key);
  if (held !== undefined) {
    kept.delete(key);
    kept.set(key, held);
    return held;
  }
  const object = decode(await storage.objects.read(repo, hash));
  kept.set(key, object);
  if (kept.size > OBJECTS_KEPT) kept.delete(kept.keys().next().value!);
  return object;
}
