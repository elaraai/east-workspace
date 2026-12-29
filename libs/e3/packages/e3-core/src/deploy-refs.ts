/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A workspace's dataset refs as a deploy reads and writes them.
 *
 * A deploy decides what each record and input is to hold from what it holds,
 * does its long work, and only then writes. The workspace's lock keeps others
 * out meanwhile, but on a hosted backend a lock is a lease, which a deploy that
 * is frozen outlives, and a writer whose own lease ran out may land beside a
 * deploy that holds its own. So the lock does not say that a ref is as it was
 * read. {@link DeployRefs} does: it reads each ref with the revision it is at,
 * and writes or removes it only while it is there still.
 *
 * @packageDocumentation
 */

import type { DatasetRef } from '@elaraai/e3-types';
import { OBJECT_CONCURRENCY, eachAtMost } from './concurrency.js';
import { DatasetRefConflictError, WorkspaceConflictError, wrapError } from './errors.js';
import type { StorageBackend } from './storage/interfaces.js';

/** A ref, and the revision it was read or written at. */
interface HeldRef {
  readonly ref: DatasetRef;
  readonly revision: string;
}

/**
 * The refusal of a deploy that another writer stopped.
 *
 * @param ws - The workspace
 * @param changed - What the other writer changed, as the refusal names it
 * @param cause - The store's own refusal
 * @returns The error to throw
 */
export function deployStopped(ws: string, changed: string, cause: Error): WorkspaceConflictError {
  return new WorkspaceConflictError(
    ws, `the deploy of '${ws}' stopped part way: ${changed} was changed by another writer, and that change was not written over. Deploy again.`, cause,
  );
}

/**
 * Another writer's change to a ref, as the store refused a write or a removal
 * over it. Whatever else the store failed on is thrown as it is, a file it
 * could not replace among them, which it calls a conflict and gives a cause
 * ({@link DatasetRefConflictError}).
 */
function changedByAnother(err: unknown): DatasetRefConflictError {
  if (!(err instanceof DatasetRefConflictError)) throw err;
  if (err.cause instanceof Error) throw err.cause;
  return err;
}

/**
 * The refs a deploy decides from: each as the deploy read it, or as it last
 * wrote it.
 *
 * @remarks
 * A ref a deploy has not read is refused here, rather than written over
 * whatever it holds. A task's output is not among them: what a deploy writes
 * there rests on nothing it read.
 */
export class DeployRefs {
  private constructor(
    private readonly storage: StorageBackend,
    private readonly repo: string,
    private readonly ws: string,
    private readonly held: Map<string, HeldRef | null>,
  ) {}

  /**
   * Reads refs, each with the revision it is at.
   *
   * @param storage - Storage backend
   * @param repo - Repository identifier
   * @param ws - Workspace name
   * @param paths - The refs' paths, each read once
   * @returns The refs as they were read
   * @throws {E3Error} When one does not read: the store's own error where it is
   *   one of e3's, and otherwise one that names the ref
   */
  static async read(storage: StorageBackend, repo: string, ws: string, paths: Iterable<string>): Promise<DeployRefs> {
    const held = new Map<string, HeldRef | null>();
    await eachAtMost([...new Set(paths)], OBJECT_CONCURRENCY, async (path) => {
      try {
        held.set(path, await storage.datasets.readVersioned(repo, ws, path));
      } catch (err) {
        throw wrapError(err, `the deploy of '${ws}' cannot read what '${path}' holds`);
      }
    });
    return new DeployRefs(storage, repo, ws, held);
  }

  /** Whether the deploy read the ref, which there may be none of. */
  has(path: string): boolean {
    return this.held.has(path);
  }

  /**
   * What the workspace holds at a path, as the deploy read it or last wrote it.
   *
   * @param path - The ref's path
   * @returns The ref, or null for none
   * @throws {Error} When the deploy has not read it
   */
  at(path: string): DatasetRef | null {
    return this.heldAt(path)?.ref ?? null;
  }

  /**
   * Writes a ref over the one the deploy read, or last wrote, and over no
   * other.
   *
   * @param path - The ref's path
   * @param ref - The ref to write
   * @throws {WorkspaceConflictError} When another writer has changed it since
   * @throws {Error} When the deploy has not read it
   */
  async write(path: string, ref: DatasetRef): Promise<void> {
    const expected = this.heldAt(path)?.revision ?? null;
    try {
      const { revision } = await this.storage.datasets.writeIf(this.repo, this.ws, path, ref, expected);
      this.held.set(path, { ref, revision });
    } catch (err) {
      throw deployStopped(this.ws, `'${path}'`, changedByAnother(err));
    }
  }

  /**
   * Removes a ref the deploy read, unless another writer has changed it since:
   * one that has is theirs, or gone already, and stays as it is. The next
   * deploy of a package that does not declare it removes it.
   *
   * @param path - The ref's path
   * @throws {Error} When the deploy has not read it
   */
  async remove(path: string): Promise<void> {
    const held = this.heldAt(path);
    if (held === null) return;
    try {
      await this.storage.datasets.remove(this.repo, this.ws, path, held.revision);
      this.held.set(path, null);
    } catch (err) {
      changedByAnother(err);
    }
  }

  private heldAt(path: string): HeldRef | null {
    const held = this.held.get(path);
    if (held === undefined) throw new Error(`the deploy of '${this.ws}' decides '${path}' without having read what it holds`);
    return held;
  }
}
