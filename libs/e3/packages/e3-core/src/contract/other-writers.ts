/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Storage backends as another writer sees them, for the cases that hold two
 * writers to losing nothing of each other's: one whose lock's lease has run
 * out, and one whose write of a ref lands when a case says.
 */

import type { DatasetRefStore, LockService, StorageBackend } from '../storage/interfaces.js';

/**
 * The backend as a writer sees it whose turn came because a lease ran out: it
 * is given every lock it asks for at once, whoever holds it. On a hosted
 * backend a lock is a lease, which a holder that is frozen outlives; a local
 * one is held for as long as its process lives, so no test can wait for it to
 * lapse.
 *
 * @param storage - The backend
 * @returns The backend whose locks keep this writer out of nothing
 */
export function leaseLapsed(storage: StorageBackend): StorageBackend {
  const acquire: LockService['acquire'] = (_repo, resource) =>
    Promise.resolve({ resource, release: () => Promise.resolve(), report: () => Promise.resolve() });
  const locks = Object.create(storage.locks, { acquire: { value: acquire } }) as LockService;
  return Object.create(storage, { locks: { value: locks } }) as StorageBackend;
}

/**
 * The backend with its conditional write of a dataset ref as a case makes it.
 *
 * @param storage - The backend
 * @param writeIf - The write, which may call the backend's own when it likes,
 *   and answer what it likes
 * @returns The backend that writes so
 */
export function writingRefs(storage: StorageBackend, writeIf: DatasetRefStore['writeIf']): StorageBackend {
  const datasets = Object.create(storage.datasets, { writeIf: { value: writeIf } }) as DatasetRefStore;
  return Object.create(storage, { datasets: { value: datasets } }) as StorageBackend;
}
