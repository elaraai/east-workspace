/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A storage backend whose writer stops part way through what it writes to a
 * workspace, for the cases that hold an operation to leaving nothing lost
 * wherever it stops.
 */

import type { DatasetRefStore, RefStore, StorageBackend } from '../storage/interfaces.js';

const DATASET_WRITES: ReadonlySet<PropertyKey> = new Set<keyof DatasetRefStore>(['write', 'writeIf', 'remove', 'removeAll']);
const WORKSPACE_WRITES: ReadonlySet<PropertyKey> = new Set<keyof RefStore>(['workspaceWrite', 'workspaceRemove']);

/**
 * The backend as a writer that stops sees it: it lands so many writes of a
 * workspace's dataset refs and of its record, and fails every one after, as
 * for a process that has gone. Its reads, its objects and its locks are the
 * backend's own.
 *
 * @param storage - The backend
 * @param writes - How many writes land
 * @param beforeEach - Called before each write that lands, with nothing of it
 *   written: what another reader finds between two writes
 * @returns The backend that stops
 */
export function stopsAfter(storage: StorageBackend, writes: number, beforeEach: () => Promise<void> = async () => {}): StorageBackend {
  let landed = 0;
  const stopping = <T extends object>(store: T, writing: ReadonlySet<PropertyKey>): T => new Proxy(store, {
    get(target, property) {
      const member = Reflect.get(target, property) as unknown;
      if (typeof member !== 'function') return member;
      return async (...args: unknown[]): Promise<unknown> => {
        if (writing.has(property)) {
          if (landed >= writes) throw new Error('the writer has stopped');
          await beforeEach();
          landed++;
        }
        return Reflect.apply(member, target, args) as unknown;
      };
    },
  });
  return Object.create(storage, {
    datasets: { value: stopping(storage.datasets, DATASET_WRITES) },
    refs: { value: stopping(storage.refs, WORKSPACE_WRITES) },
  }) as StorageBackend;
}
