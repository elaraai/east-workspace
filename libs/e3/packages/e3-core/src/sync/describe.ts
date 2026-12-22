/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A selection of a workspace, described: what a replica is made from.
 *
 * A description holds the replica's package as a value ({@link selectionCut}),
 * the ref of each dataset on the selection's edge, and the e3 release that
 * wrote it. An edge dataset's ref carries the version vector the origin's
 * loop gives it: a root input's own entry, which for a record names its head
 * commit, and a task's output the root inputs it was made from. A record on
 * the edge is described by its state, which names its primary and its
 * indexes; the replica neither holds nor needs the commit its entry names.
 * The selection's outputs are not described: a replica's own run writes them.
 *
 * A replica's loop takes its edge for root inputs, so it cannot tell that two
 * of them were made from two values of one input. The origin's run would make
 * the older one again first; a replica's cannot, so such a selection is
 * refused. A composite record's rows come from the values its sources were
 * last loaded from, which its ref keeps beside its head commit, so they count
 * as what a task's output was made from does.
 */

import { StringType, equalFor, variant } from '@elaraai/east';
import { E3_RELEASE, type DatasetRef, type SyncDescription, type SyncSelection, type VersionVector } from '@elaraai/e3-types';
import { dataflowGetGraph } from '../dataflow.js';
import { checkVersionConsistency, inputVersionVector, keypathToRefPath, mergeVersionVectors } from '../dataset-refs.js';
import { SyncSelectionError, WorkspaceLockError, checkHash, checkName, lockStateToHolderInfo } from '../errors.js';
import { packageObjectRead } from '../packages.js';
import { decodeFeedSlot, loadFeedSlot } from '../record-load-slots.js';
import { withRunningWork } from '../running-work.js';
import type { LockHandle, StorageBackend } from '../storage/interfaces.js';
import { readStateOrThrow } from '../workspaces.js';
import { selectionCut } from './selection.js';

/** Whether two of a version vector's hashes are the same. */
const sameHash = equalFor(StringType);

/**
 * Options for {@link syncDescribe}.
 */
export interface SyncDescribeOptions {
  /**
   * Values to describe edge datasets by, in place of their refs': keypath to
   * object hash, such as the outputs the execution cache will answer tasks
   * with. A value a ref does not hold is given the version vector the
   * origin's loop gives the output it is: its task's inputs' vectors,
   * merged, each input's given value or its ref's. A keypath on no edge is
   * consulted only as such an input.
   */
  readonly values?: ReadonlyMap<string, string>;
  /** Externally-held shared workspace lock (L2) to reuse without re-acquiring. */
  readonly lock?: LockHandle;
  /** Externally-held shared `TASKS_LOCK` (L1) acquired ahead of `lock`. */
  readonly tasksLock?: LockHandle;
}

/**
 * Describes a selection of a workspace.
 *
 * Holds the workspace's lock shared, as a bundle's export does, for the read
 * alone: what a replica fetches afterwards is the replica's to fetch.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param ws - Workspace name
 * @param selection - The tasks to describe
 * @param options - Values to describe edge datasets by
 * @returns The description
 * @throws {InvalidNameError} When `ws` is no workspace's name, or a value
 *   given is not an object hash
 * @throws {WorkspaceNotFoundError} When the workspace does not exist
 * @throws {WorkspaceNotDeployedError} When no package is deployed to it
 * @throws {WorkspaceLockError} When something holds it exclusively
 * @throws {SyncSelectionError} When the selection cannot be cut, or a task of
 *   it would read values made from two values of one input, a composite
 *   record's among them, naming it
 *
 * @example
 * ```ts
 * const description = await syncDescribe(storage, repo, 'dev', variant('partial', {
 *   tasks: ['first', 'second'], binds: { paths: [], functions: [], records: [], pages: [] }, records: [],
 * }));
 * ```
 */
export async function syncDescribe(
  storage: StorageBackend,
  repo: string,
  ws: string,
  selection: SyncSelection,
  options: SyncDescribeOptions = {},
): Promise<SyncDescription> {
  checkName('workspace', ws);
  if (options.lock !== undefined && options.tasksLock === undefined) {
    throw new Error('syncDescribe: options.lock requires options.tasksLock to preserve L1-before-L2 lock order');
  }
  for (const hash of options.values?.values() ?? []) checkHash('object hash', hash);
  const describeLocked = async (): Promise<SyncDescription> => {
    const ownLock = options.lock === undefined
      ? await storage.locks.acquire(repo, ws, variant('export', null), { mode: 'shared' })
      : null;
    if (options.lock === undefined && ownLock === null) {
      const state = await storage.locks.getState(repo, ws);
      throw new WorkspaceLockError(ws, state ? lockStateToHolderInfo(state) : undefined);
    }
    try {
      const state = await readStateOrThrow(storage, repo, ws);
      const pkg = await packageObjectRead(storage, repo, state.packageHash);
      const graph = await dataflowGetGraph(storage, repo, ws);
      const cut = selectionCut(pkg, graph, selection);

      // Each ref is read once, so what is checked is what is described
      const refs = new Map<string, Promise<DatasetRef | null>>();
      const refOf = (keypath: string): Promise<DatasetRef | null> => {
        let ref = refs.get(keypath);
        if (ref === undefined) {
          ref = storage.datasets.read(repo, ws, keypathToRefPath(keypath));
          refs.set(keypath, ref);
        }
        return ref;
      };

      // The sources a dataflow loads of each composite record, by its keypath
      const loadedSources = new Map<string, string[]>();
      for (const task of graph.tasks) {
        if (task.load.type === 'some') loadedSources.set(task.output, [...loadedSources.get(task.output) ?? [], task.load.value.source]);
      }
      // Version vectors merged as the origin's loop merges them, when they
      // name one value of each input, and so does what each composite record
      // they name was loaded from, a record that was made from another
      // followed in turn. What a commit its record has moved past was loaded
      // from is kept nowhere: each input counts there at a version of that
      // commit's own, which nothing else was made from.
      const mergeOf = async (vectors: VersionVector[]): Promise<ReturnType<typeof checkVersionConsistency>> => {
        const named = [...vectors];
        const followed = new Set<string>();
        for (let i = 0; i < named.length; i++) {
          for (const [keypath, commit] of named[i]!) {
            const sources = loadedSources.get(keypath);
            const at = `${keypath}@${commit}`;
            if (sources === undefined || followed.has(at)) continue;
            followed.add(at);
            const ref = await refOf(keypath);
            if (ref?.type !== 'value') continue;
            const held = sameHash(ref.value.versions.get(keypath) ?? ref.value.hash, commit);
            for (const source of sources) {
              const feed = decodeFeedSlot(ref.value.versions.get(loadFeedSlot(source)));
              named.push(held ? feed : new Map([...feed.keys()].map((input) => [input, commit])));
            }
          }
        }
        const checked = checkVersionConsistency(named);
        return checked.consistent ? { consistent: true, merged: mergeVersionVectors(vectors) } : checked;
      };

      // Each keypath's version vector, as the origin's loop gives it. A root
      // input's is its own entry: its ref's, which for a record names its head
      // commit, or its value's hash. A task's output's is its ref's, or, for a
      // value given that its ref does not hold, its task's inputs' merged.
      // Exclude fed load nodes from `producers` so composite records stay root
      // inputs (keeping their commit VV rather than colliding with load feeds).
      const producers = new Map(graph.tasks.filter((task) => task.load.type === 'none').map((task) => [task.output, task]));
      const vectors = new Map<string, Promise<VersionVector>>();
      const vectorOf = (keypath: string): Promise<VersionVector> => {
        let vector = vectors.get(keypath);
        if (vector === undefined) {
          vector = (async (): Promise<VersionVector> => {
            const given = options.values?.get(keypath);
            const ref = await refOf(keypath);
            const producer = producers.get(keypath);
            if (producer === undefined) {
              const hash = given ?? (ref?.type === 'value' ? ref.value.hash : undefined);
              if (hash === undefined) return new Map();
              const own = given === undefined && ref?.type === 'value' ? ref.value.versions.get(keypath) : undefined;
              return inputVersionVector(keypath, own ?? hash);
            }
            const holds = ref !== null && ref.type !== 'unassigned' && (given === undefined || (ref.type === 'value' && ref.value.hash === given));
            if (holds) return ref.value.versions;
            if (given === undefined) return new Map();
            const merged = await mergeOf(await Promise.all(producer.inputs.map(vectorOf)));
            if (!merged.consistent) {
              throw new SyncSelectionError(`the value given for '${keypath}' was made from two values of '${merged.conflictPath}'`);
            }
            return merged.merged;
          })();
          vectors.set(keypath, vector);
        }
        return vector;
      };

      // Each task of the cut reads values made from one value of each input,
      // what the cut writes as the replica's loop will make it
      const cutWrites = new Map(cut.tasks.map((task) => [task.output, task]));
      const made = new Map<string, Promise<VersionVector>>();
      const madeOf = (keypath: string): Promise<VersionVector> => {
        const task = cutWrites.get(keypath);
        if (task === undefined) return vectorOf(keypath);
        let vector = made.get(keypath);
        if (vector === undefined) {
          vector = (async (): Promise<VersionVector> => {
            const merged = await mergeOf(await Promise.all(task.inputs.map(madeOf)));
            if (!merged.consistent) {
              throw new SyncSelectionError(`'${task.name}' would read values made from two values of '${merged.conflictPath}': the origin makes the older again first`);
            }
            return merged.merged;
          })();
          made.set(keypath, vector);
        }
        return vector;
      };
      for (const task of cut.tasks) await madeOf(task.output);

      const datasets = new Map<string, DatasetRef>();
      for (const keypath of cut.edge) {
        const refPath = keypathToRefPath(keypath);
        const given = options.values?.get(keypath);
        const ref = given !== undefined ? null : await refOf(keypath);
        const hash = given ?? (ref?.type === 'value' ? ref.value.hash : undefined);
        if (hash !== undefined) {
          datasets.set(refPath, variant('value', { hash, versions: await vectorOf(keypath) }));
        } else if (ref?.type === 'null') {
          datasets.set(refPath, variant('null', { versions: await vectorOf(keypath) }));
        } else {
          datasets.set(refPath, variant('unassigned', null));
        }
      }

      return {
        release: E3_RELEASE,
        origin: { name: state.packageName, version: state.packageVersion, hash: state.packageHash },
        package: cut.package,
        deployedAt: state.deployedAt,
        datasets,
        executions: [],
      };
    } finally {
      await ownLock?.release();
    }
  };
  return options.tasksLock !== undefined
    ? describeLocked()
    : withRunningWork(storage, repo, describeLocked);
}

/**
 * The objects a replica must hold before its refs are written: each task
 * object its package names, each value a dataset of it holds, and each
 * execution's output. Every other object a replica needs is reached from
 * these. They are not the origin's package, a record's commits, or a plan.
 *
 * @param description - The description
 * @returns The roots, each once, sorted
 *
 * @example
 * ```ts
 * const roots = descriptionRoots(await syncDescribe(storage, repo, 'dev', selection));
 * await touchReachable(storage, repo, roots); // every object a replica of it may read
 * ```
 */
export function descriptionRoots(description: SyncDescription): string[] {
  const roots = new Set<string>(description.package.tasks.values());
  for (const ref of description.datasets.values()) {
    if (ref.type === 'value') roots.add(ref.value.hash);
  }
  for (const { status } of description.executions) {
    if (status.type === 'success') roots.add(status.value.outputHash);
  }
  return [...roots].sort();
}
