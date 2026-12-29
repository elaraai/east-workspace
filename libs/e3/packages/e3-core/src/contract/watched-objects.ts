/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Storage backends that tell a case what they are asked, for the cases that hold
 * a path to what it reads, or that act as it reads; and what they are told of an
 * execution, for those that hold a runner to what it records of one, and when.
 */

import type { ExecutionStatus } from '@elaraai/e3-types';
import type { RefStore, StorageBackend } from '../storage/interfaces.js';

/**
 * A backend that is `storage`, telling `asked` each object its object store
 * is asked about by hash: the method asked, and the hash.
 *
 * @remarks
 * A test of what a path reads counts by it: an object read once, or never
 * asked for. One that throws stands for a store that fails there. `touch` is
 * told once for each hash it is given. A method that takes no hash
 * (`writeMany`) is not told.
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
        if (key === 'touch') for (const hash of args[1] as string[]) asked(key, hash);
        else if (typeof key === 'string' && typeof args[1] === 'string') asked(key, args[1]);
        return Reflect.apply(member, target, args);
      };
    },
  });
  return new Proxy(storage, { get: (target, key) => (key === 'objects' ? objects : Reflect.get(target, key, target) as unknown) });
}

/**
 * A backend that is `storage`, telling `told` how an execution stands each time
 * that is recorded.
 *
 * @param storage - The backend
 * @param told - Told the status, once the store holds it and before whoever
 *   recorded it goes on
 * @returns The backend
 */
export function watchExecutions(storage: StorageBackend, told: (status: ExecutionStatus) => Promise<void> | void): StorageBackend {
  const refs = new Proxy(storage.refs, {
    get(target, key) {
      const member: unknown = Reflect.get(target, key, target);
      if (typeof member !== 'function') return member;
      if (key !== 'executionWrite') return (...args: unknown[]): unknown => Reflect.apply(member, target, args);
      return async (...args: Parameters<RefStore['executionWrite']>): Promise<void> => {
        await target.executionWrite(...args);
        await told(args[4]);
      };
    },
  });
  return new Proxy(storage, { get: (target, key) => (key === 'refs' ? refs : Reflect.get(target, key, target) as unknown) });
}
