/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A record's indexes, built over its rows: the one door a reindex, a deploy and
 * a restore build them through, and the one place that says which of a state's
 * are not those its record declares. A load builds its own source's by the same
 * task ({@link indexBuildTask}).
 *
 * An index is built a source at a time, a plain record's rows being one
 * source's (`record-state.ts`).
 *
 * Strictly portable (zero Node built-ins).
 *
 * @packageDocumentation
 */

import { StringType, compareFor, encodeBeast2For, none, some, variant } from '@elaraai/east';
import { TASK_OBJECT_KIND, TaskObjectType, decodeRecordIndexObject, type RecordIndexObject, type TaskObject } from '@elaraai/e3-types';
import { OBJECT_CONCURRENCY, eachAtMost } from './concurrency.js';
import type { TaskRunner } from './execution/interfaces.js';
import { keptObject } from './memo.js';
import { computeHash } from './objects.js';
import { mergeSummaryManifests } from './record-composite.js';
import { PLAIN_SOURCE, heldUnder, type RecordIndexRefs, type RecordRows, type RecordStateRefs } from './record-state.js';
import type { StorageBackend } from './storage/interfaces.js';

const compareString = compareFor(StringType);
const encodeTaskObject = encodeBeast2For(TaskObjectType);

/**
 * The task an index is built by, over one source's rows.
 *
 * @remarks
 * Written from the index object: the build program as the body, on the runner
 * its author chose, over the rows, partitioned with no `by`, into a `dict`
 * output. It runs as any task does, so a build over rows it has built before is
 * served from the execution cache, and a larger one runs as the engine's
 * pieces. An ordinary index's entry is emitted by one piece, since its `k` is
 * one piece's, so its output takes no merge; a summary's is emitted by every
 * piece holding a row of its key (#1039), and its output names the merge its
 * index object carries, which sums them.
 *
 * @param index - The index object
 * @returns The task object, the same for every source and every build
 */
export function indexBuildTask(index: RecordIndexObject): TaskObject {
  return {
    kind: TASK_OBJECT_KIND,
    body: variant('east', { program: index.buildIr, before: [] }),
    runner: index.runner,
    inputs: [{ path: [], index: none, source: none, partition: some(variant('cut', { by: [] })) }],
    output: { path: [], kind: variant('dict', { merge: index.form.type === 'summary' ? some(index.form.value.mergeIr) : none }) },
    role: variant('data', null),
    environment: none,
  };
}

/** The hash {@link indexBuildTask}'s object is stored under, without storing it. */
export function indexBuildTaskHash(index: RecordIndexObject): string {
  return computeHash(encodeTaskObject(indexBuildTask(index)));
}

/** Whether a state keeps an index's sources merged beside them: a composite
 *  record's summary, whose reader wants one total a key. A plain record's one
 *  source is its whole. */
function keepsMerged(kind: RecordStateRefs['kind'], index: RecordIndexObject): boolean {
  return kind === 'composite' && index.form.type === 'summary';
}

/** What is told of a build as it starts, what stops it, and whether it may be
 *  one made before. */
export interface IndexBuildOptions {
  /** Run every build and every merge, whatever the execution cache holds: a
   *  reindex's, which puts right what an earlier one got wrong. Absent, a build
   *  over rows built before is served from the cache. */
  readonly force?: boolean;
  readonly signal?: AbortSignal;
  /** Pass `-v` to each build's runner. */
  readonly verbose?: boolean;
  /** Told of each build as it starts: the index, and its place among the
   *  builds, from 1. */
  readonly onBuild?: (index: string, build: number, builds: number) => void;
}

/** Why a build ended with no index. */
export type IndexBuildFailure =
  | {
    readonly kind: 'failed';
    readonly exitCode: number;
    readonly stderr: string;
    /** The execution that ended so, where it is one to read the log of. */
    readonly taskHash?: string;
    readonly inputsHash?: string;
    readonly executionId?: string;
  }
  | { readonly kind: 'invalid'; readonly message: string };

/**
 * Builds indexes over a state's rows.
 *
 * @remarks
 * Each index is built a source at a time by its task ({@link indexBuildTask}),
 * and a composite record's summary is merged from what its sources left
 * (`mergeSummaryManifests`). e3-core never evaluates the index functions: it
 * runs a program and takes what it emits into the store.
 *
 * @param storage - Storage backend
 * @param runner - Task runner the builds run on
 * @param repo - Repository identifier
 * @param indexes - Index name -> RecordIndexObject hash, from the record object
 * @param rows - The rows to build over
 * @param opts - Whether each build runs though the cache holds it, cancellation
 *   and verbosity, and what is told of each build
 * @returns The built indexes, or the first build's failure
 */
export async function buildRecordIndexes(
  storage: StorageBackend,
  runner: TaskRunner,
  repo: string,
  indexes: ReadonlyMap<string, string>,
  { kind, sources }: RecordRows,
  opts: IndexBuildOptions = {},
): Promise<{ readonly built: Map<string, RecordIndexRefs> } | { readonly failure: IndexBuildFailure }> {
  const run = {
    ...(opts.force !== undefined && { force: opts.force }),
    ...(opts.signal !== undefined && { signal: opts.signal }),
    ...(opts.verbose !== undefined && { verbose: opts.verbose }),
  };
  const built = new Map<string, RecordIndexRefs>();
  for (const [name, index] of indexes) {
    opts.onBuild?.(name, built.size + 1, indexes.size);
    const object = await keptObject(storage, repo, index, decodeRecordIndexObject);
    const taskHash = await storage.objects.write(repo, encodeTaskObject(indexBuildTask(object)));
    const manifests = new Map<string, string>();
    let failure: IndexBuildFailure | undefined;
    await eachAtMost([...sources.keys()].sort(compareString), OBJECT_CONCURRENCY, async (source) => {
      if (failure !== undefined) return;
      // An index's program is pure: any runtime runs it alike (#1573)
      const result = await runner.execute(storage, taskHash, [sources.get(source)!], { ...run, anyRuntime: true });
      const what = `building index '${name}'${source === PLAIN_SOURCE ? '' : ` for source '${source}'`}`;
      if (result.cancelled) failure ??= { kind: 'failed', exitCode: -1, stderr: 'aborted' };
      else if (result.state === 'failed') {
        failure ??= { kind: 'failed', exitCode: result.exitCode ?? -1, stderr: `${what}: ${result.error ?? `exit code ${result.exitCode}`}` };
      } else if (result.state !== 'success' || result.outputHash === undefined) {
        failure ??= { kind: 'invalid', message: `${what}: ${result.error ?? 'the build wrote no output'}` };
      } else manifests.set(source, result.outputHash);
    });
    if (failure !== undefined) return { failure };

    let merged: RecordIndexRefs['merged'] = none;
    if (keepsMerged(kind, object)) {
      const outcome = await mergeSummaryManifests(storage, runner, repo, object, manifests, run);
      if ('handedBack' in outcome) return { failure: { kind: 'failed', exitCode: -1, stderr: `summary merge handed back: ${outcome.handedBack}` } };
      if ('cancelled' in outcome) {
        const { taskHash: merge, inputsHash, executionId } = outcome;
        return {
          failure: {
            kind: 'failed', exitCode: -1, stderr: 'aborted',
            ...(merge !== undefined && { taskHash: merge }), ...(inputsHash !== undefined && { inputsHash }), ...(executionId !== undefined && { executionId }),
          },
        };
      }
      if ('failure' in outcome) return { failure: outcome.failure };
      merged = some(outcome.merged);
    }
    built.set(name, { index, sources: manifests, merged });
  }
  return { built };
}

/**
 * The indexes a state does not hold as its record declares them: what a deploy
 * and a restore build.
 *
 * @remarks
 * One is held when the state was built under the index object declared, over
 * the sources declared, a manifest for each, with a summary's sources merged
 * where the record keeps them so.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param declared - Index name -> RecordIndexObject hash, from the record object
 * @param names - The record's `sourceNames`
 * @param state - The state it holds, or `null` for one not stored yet, which
 *   holds none
 * @returns The indexes to build, by name, in the order declared
 */
export async function owedIndexes(
  storage: StorageBackend, repo: string, declared: ReadonlyMap<string, string>, names: readonly string[], state: RecordStateRefs | null,
): Promise<Map<string, string>> {
  const owed = new Map<string, string>();
  for (const [name, index] of declared) {
    const held = state !== null && heldUnder(state.sources, names) ? state.indexes.get(name) : undefined;
    const asDeclared = held !== undefined && held.index === index && heldUnder(held.sources, names)
      // A plain record merges nothing, so its index objects are not read
      && (state!.kind === 'plain'
        || (held.merged.type === 'some') === keepsMerged(state!.kind, await keptObject(storage, repo, index, decodeRecordIndexObject)));
    if (!asDeclared) owed.set(name, index);
  }
  return owed;
}

/**
 * Every index a record declares, over a state's rows: those owed, built, and
 * the others as the state holds them. One the record does not declare is left
 * out.
 *
 * @param storage - Storage backend
 * @param runner - Task runner the builds run on; none is needed where none is owed
 * @param repo - Repository identifier
 * @param declared - Index name -> RecordIndexObject hash, from the record object
 * @param owed - Those to build ({@link owedIndexes})
 * @param rows - The rows, under the sources declared
 * @param state - The state that holds the others
 * @param opts - Cancellation and verbosity, and what is told of each build
 * @returns The indexes, in the order declared, or the first build's failure
 */
export async function reconciledIndexes(
  storage: StorageBackend,
  runner: TaskRunner | undefined,
  repo: string,
  declared: ReadonlyMap<string, string>,
  owed: ReadonlyMap<string, string>,
  rows: RecordRows,
  state: RecordStateRefs,
  opts: IndexBuildOptions = {},
): Promise<{ readonly indexes: Map<string, RecordIndexRefs> } | { readonly failure: IndexBuildFailure }> {
  if (owed.size > 0 && runner === undefined) throw new Error(`no task runner was given to build ${[...owed.keys()].join(', ')}`);
  const outcome = owed.size === 0 ? { built: new Map<string, RecordIndexRefs>() } : await buildRecordIndexes(storage, runner!, repo, owed, rows, opts);
  if ('failure' in outcome) return outcome;
  return { indexes: new Map([...declared.keys()].map((name) => [name, outcome.built.get(name) ?? state.indexes.get(name)!])) };
}
