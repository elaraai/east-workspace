/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A hub's object key for each repository its sessions serve: what a rack
 * that keeps what it fetched only sealed (`RACK_SEALED_OBJECTS`) is granted
 * with each lease of the repository (`RackLeaseEvent.objectKey`).
 *
 * @remarks
 * A key is made the first time a lease of its repository is granted to such
 * a rack, of random bytes, and kept in the hub's private home beside its TLS
 * key (`repo-keys.beast2`, an envelope written atomically at 0600), by the
 * repository's alias, which every session of the repository shares. It is
 * never printed. A rack can open what it kept of a repository only with that
 * repository's key: with the hub stopped, removing the file makes every
 * rack's kept copies of every repository useless, and the next grant makes
 * new keys.
 */

import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { BlobType, DictType, StringType, decodeBeast2For, encodeBeast2For, type ValueTypeOf } from '@elaraai/east';
import { ensureRackHome, REPO_KEYS_FILE } from '../paths.js';
import { MutationQueue, readStateFile, writeStateFile } from '../state-file.js';
import { RACK_OBJECT_KEY_BYTES } from '../protocol/task-envelope.js';

/** The repositories' object keys, by repository alias. */
export const RepoKeysFileType = DictType(StringType, BlobType);
type RepoKeysFile = ValueTypeOf<typeof RepoKeysFileType>;
const encode = encodeBeast2For(RepoKeysFileType);
const decode = decodeBeast2For(RepoKeysFileType);

/**
 * The repositories' object keys a hub keeps, one writer at a time.
 *
 * @example
 * ```ts
 * const keys = await RepoKeys.open(rackHome());
 * const key = await keys.keyFor(session.alias);
 * ```
 */
export class RepoKeys {
  private readonly queue = new MutationQueue();

  private constructor(private readonly file: string, private keys: RepoKeysFile) {}

  /**
   * Opens a hub's keys: those its file holds, or none.
   *
   * @param home - The private rack home this hub owns
   * @returns The keys
   * @throws {Error} When the file is in no form this release reads (corrupt,
   *   cut short, or written by a later release), or holds a key that is not
   *   {@link RACK_OBJECT_KEY_BYTES} long: naming the file, and what removing
   *   it costs
   * @example
   * ```ts
   * const keys = await RepoKeys.open(home);
   * ```
   */
  static async open(home: string): Promise<RepoKeys> {
    const file = join(ensureRackHome(home), REPO_KEYS_FILE);
    const refused = (why: string): Error => new Error(`${file} ${why}. With the hub stopped, removing it (or updating e3, if a later release wrote it) `
      + 'makes new keys as racks are next granted leases: what racks kept sealed under the old ones can no longer be opened, and nothing else is lost');
    let keys: RepoKeysFile;
    try {
      const bytes = await readStateFile(file);
      keys = bytes === null ? new Map() : decode(bytes);
    } catch (err) {
      throw refused(`cannot be read (${err instanceof Error ? err.message : String(err)})`);
    }
    for (const key of keys.values()) {
      if (key.byteLength !== RACK_OBJECT_KEY_BYTES) throw refused(`holds a key of ${key.byteLength} bytes, where every key is ${RACK_OBJECT_KEY_BYTES}`);
    }
    return new RepoKeys(file, keys);
  }

  /**
   * A repository's key: the one kept, or one made now and written to the file
   * before it is answered. Asks at once are taken one at a time, so a
   * repository has one key.
   *
   * @param repo - The repository's alias
   * @returns A copy of its key's {@link RACK_OBJECT_KEY_BYTES} bytes
   * @throws {Error} When the alias is empty, or a new key could not be written
   * @example
   * ```ts
   * const event = { ...stored, objectKey: writeRackLeaseObjectKey(await keys.keyFor(lease.repo)) };
   * ```
   */
  keyFor(repo: string): Promise<Uint8Array> {
    if (repo.length === 0) return Promise.reject(new Error('A repository\'s key is kept by its alias, which is not empty'));
    return this.queue.run(async () => {
      const kept = this.keys.get(repo);
      if (kept !== undefined) return new Uint8Array(kept);
      const key = new Uint8Array(randomBytes(RACK_OBJECT_KEY_BYTES));
      const next = decode(encode(this.keys));
      next.set(repo, key);
      await writeStateFile(this.file, encode(next));
      this.keys = next;
      return new Uint8Array(key);
    });
  }
}
