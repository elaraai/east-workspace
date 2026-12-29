/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A storage backend that tells a case each object it is asked for, for the
 * cases that hold a path to what it reads, or that act as it reads.
 */

import type { StorageBackend } from '../storage/interfaces.js';

/**
 * A backend that is `storage`, telling `asked` each object its object store
 * is asked about by hash: the method asked, and the hash.
 *
 * @remarks
 * A test of what a path reads counts by it: an object read once, or never
 * asked for. One that throws stands for a store that fails there. A method that
 * takes no single hash (`writeMany`, `touch`) is not told.
 *
 * @param storage - The backend
 * @param asked - Told the object store's method and the object's hash, before
 *   the method runs
 * @returns The backend
 */
export function watchObjects(storage: StorageBackend, asked: (method: string, hash: string) => void): StorageBackend {
  const objects = new Proxy(storage.objects, {
    get(target, key) {
      const member: unknown = Reflect.get(target, key, target);
      if (typeof member !== 'function') return member;
      return (...args: unknown[]): unknown => {
        if (typeof key === 'string' && typeof args[1] === 'string') asked(key, args[1]);
        return Reflect.apply(member, target, args);
      };
    },
  });
  return new Proxy(storage, { get: (target, key) => (key === 'objects' ? objects : Reflect.get(target, key, target) as unknown) });
}
