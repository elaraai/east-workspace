/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * What a load that wrote every row of its source anew changes of the source's
 * indexes (#2145): worked out from the rows that differ, and done to the indexes
 * held.
 *
 * A `source.loadDiff` is given the rows its source is to hold, and nothing says
 * which of them changed. So the rows it wrote are compared with those held, each
 * side read where the two do not share a segment ({@link rowsMoved}). Then each
 * index's own build runs over the rows that went, and over those that came, and
 * what became of its entries between the two is done to the index held
 * ({@link indexMoved}), beside a summary's totals of every source. What that
 * leaves is what a build over every row leaves, hash for hash.
 *
 * An index is built over every row where that runs its program over no more of
 * them: the rows that differ, as they were and as they are, against all of them.
 * Both count the same work, so neither is weighed against a number of ours. It is
 * built so too where a change cannot be told or does not fit: the rows or the
 * index lie in segments an older release cut, or the index does not hold what its
 * rows gave it.
 *
 * Portable: it reaches nothing of Node.
 *
 * @packageDocumentation
 */

import { encodeBeast2For, none, some, variant, type EastTypeValue } from '@elaraai/east';
import { TaskObjectType, type RecordIndexObject } from '@elaraai/e3-types';
import { DatasetSegments } from './dataset-open.js';
import type { TaskExecuteOptions, TaskResult, TaskRunner } from './execution/interfaces.js';
import { runTogether } from './execution/together.js';
import { inputsHash } from './executions.js';
import { computeHash } from './objects.js';
import { entriesMoved, rowsNotIn, totalsMoved } from './record-delta-programs.js';
import { indexBuildTask } from './record-indexes.js';
import { executeWhole, patchTask, storedTask } from './record-launch.js';
import { patchMoved, unshared } from './record-patch.js';
import { manifestCutElsewhere } from './store-collection.js';
import type { StorageBackend } from './storage/interfaces.js';

const encodeTaskObject = encodeBeast2For(TaskObjectType);

/** A step that did not succeed: what it was doing, and its execution. */
export interface StepEnded {
  readonly kind: 'ended';
  readonly doing: string;
  readonly taskHash: string;
  readonly inputsHash: string;
  readonly execution: TaskResult;
}

/** What steps that succeeded came to beside their output. */
interface StepsRan {
  /** Whether the cache served every one. */
  readonly cached: boolean;
  /** The most memory any of them used, where their runner says. */
  readonly peakBytes?: number;
}

/** The rows of a source that two versions of it do not hold alike. */
export interface RowsMoved extends StepsRan {
  readonly kind: 'moved';
  /** Those of the one before that are gone, or are not so now: a manifest. */
  readonly went: string;
  /** Those of the one after that are new, or were not so. */
  readonly came: string;
}

/** The task two versions of a source's rows are compared by, one way round: both
 *  are cut at the same keys, so it runs in pieces as an index's build does. */
function rowsTask(program: Uint8Array): Uint8Array {
  const cut = some(variant('cut', { by: [] }));
  return storedTask(program, [cut, cut], variant('dict', { merge: none }));
}

/**
 * The rows of a source that a load which wrote them all anew changed.
 *
 * @param storage - Storage backend
 * @param runner - Task runner
 * @param repo - Repository identifier
 * @param rows - The source's rows as the record holds them and as the load wrote
 *   them: their manifests
 * @param options - Each execution's options
 * @returns The rows that went and those that came; or `null` where the source's
 *   indexes are to be built over every row, since as many went and came as there
 *   are, or the rows held are not cut as this release cuts them; or the comparison
 *   that did not succeed
 *
 * @example
 * ```ts
 * const moved = await rowsMoved(storage, runner, repo, { held, written }, { signal });
 * if (moved?.kind === 'moved') moved.came; // the rows that are new, or changed
 * ```
 */
export async function rowsMoved(
  storage: StorageBackend, runner: Pick<TaskRunner, 'execute'>, repo: string,
  { held, written }: { readonly held: string; readonly written: string }, options: TaskExecuteOptions = {},
): Promise<RowsMoved | StepEnded | null> {
  const [was, is] = await Promise.all([DatasetSegments.open(storage, repo, held), DatasetSegments.open(storage, repo, written)]);
  // At least as many rows went or came as the two counts differ by
  if (Math.abs(is.elementCount - was.elementCount) >= is.elementCount) return null;
  if (manifestCutElsewhere(was.manifest) !== null) return null;

  const [{ stored: older }, { stored: newer }] = await Promise.all([unshared(storage, repo, was, is), unshared(storage, repo, is, was)]);
  const program = rowsNotIn(is.typeValue);
  const [, taskHash] = await storage.objects.writeMany(repo, [program, rowsTask(program)]);
  const compared = await runBoth(storage, runner, repo, taskHash!, 'comparing the rows', [[older.hash, newer.hash], [newer.hash, older.hash]], options);
  if (compared.kind === 'ended') return compared;
  const { outputs: [went, came], ...ran } = compared;
  const [gone, come] = await Promise.all([DatasetSegments.open(storage, repo, went), DatasetSegments.open(storage, repo, came)]);
  if (gone.elementCount + come.elementCount >= is.elementCount) return null;
  return { ...ran, kind: 'moved', went, came };
}

/** An index a source's rows changed. */
export interface IndexMoved extends StepsRan {
  readonly kind: 'moved';
  /** The source's part of it, as the rows leave it: a manifest. */
  readonly own: string;
  /** A summary's totals of every source, changed as the source's part was. */
  readonly merged?: string;
}

/**
 * Does to an index what became of its source's rows.
 *
 * @remarks
 * The rows are read by the index's own program, so no program of e3's has to know
 * how an index is made of its rows. Over the rows that went it gives the entries
 * they had, and over those that came the entries they have.
 *
 * @param storage - Storage backend
 * @param runner - Task runner
 * @param repo - Repository identifier
 * @param name - The index
 * @param index - Its object
 * @param held - The manifests the record holds of it: the source's part, and a
 *   summary's totals of every source
 * @param rows - The rows that went, and those that came
 * @param options - Each execution's options
 * @returns The index as the rows leave it; or `null` where it does not take the
 *   change, and is to be built over every row; or the step that did not succeed
 *
 * @example
 * ```ts
 * const changed = await indexMoved(storage, runner, repo, 'by_status', index, { own }, moved, { signal });
 * if (changed?.kind === 'moved') changed.own; // the source's part of the index
 * ```
 */
export async function indexMoved(
  storage: StorageBackend, runner: Pick<TaskRunner, 'execute'>, repo: string,
  name: string, index: RecordIndexObject, held: { readonly own: string; readonly merged?: string }, rows: RowsMoved, options: TaskExecuteOptions = {},
): Promise<IndexMoved | StepEnded | null> {
  const taskHash = await storage.objects.write(repo, encodeTaskObject(indexBuildTask(index)));
  const built = await runBoth(storage, runner, repo, taskHash, `building index '${name}'`, [[rows.went], [rows.came]], options);
  if (built.kind === 'ended') return built;
  const { outputs: [before, after] } = built;
  const patched = await patchMoved(storage, runner, repo, {
    target: name, summary: index.form.type === 'summary', before, after, held: [held.own, ...(held.merged === undefined ? [] : [held.merged])],
  }, options);
  if (patched.kind === 'refused') return null;
  if (patched.kind === 'ended') {
    const { taskHash: launch, inputsHash: inputs, execution } = patched;
    return { kind: 'ended', doing: `applying the changes to '${name}'`, taskHash: launch, inputsHash: inputs, execution };
  }
  const [own, merged] = patched.manifests;
  const peakBytes = Math.max(built.peakBytes ?? 0, patched.peakBytes ?? 0);
  return {
    kind: 'moved', own: own!, ...(merged !== undefined && { merged }),
    cached: built.cached && patched.cached, ...(peakBytes > 0 && { peakBytes }),
  };
}

/** Runs a task over two sets of inputs side by side: both outputs, whole; or the
 *  first execution that did not succeed, the other stopped. */
async function runBoth(
  storage: StorageBackend, runner: Pick<TaskRunner, 'execute'>, repo: string, taskHash: string, doing: string,
  inputs: readonly [string[], string[]], options: TaskExecuteOptions,
): Promise<(StepsRan & { readonly kind: 'ran'; readonly outputs: readonly [string, string] }) | StepEnded> {
  const results: [TaskResult?, TaskResult?] = [];
  const ended = await runTogether([0, 1] as const, inputs.length, options, async (side, shared): Promise<StepEnded | undefined> => {
    const execution = await executeWhole(storage, runner, repo, taskHash, inputs[side], [], { ...options, ...shared });
    if (execution.state !== 'success' || execution.outputHash === undefined) {
      return { kind: 'ended', doing, taskHash, inputsHash: inputsHash(inputs[side]), execution };
    }
    results[side] = execution;
    return undefined;
  });
  if (ended !== undefined) return ended;
  const [one, other] = results as [TaskResult, TaskResult];
  const peakBytes = Math.max(one.peakBytes ?? 0, other.peakBytes ?? 0);
  return { kind: 'ran', outputs: [one.outputHash!, other.outputHash!], cached: one.cached && other.cached, ...(peakBytes > 0 && { peakBytes }) };
}

/**
 * The task a source's rows are compared by, by hash: how a caller that knows a
 * load by its record finds the executions of its steps.
 *
 * @param rowsType - The type of the source's rows, as the record holds them
 * @returns The task's hash
 */
export function rowsTaskHash(rowsType: EastTypeValue): string {
  return computeHash(rowsTask(rowsNotIn(rowsType)));
}

/**
 * The task by which what became of an index's entries, or of a summary's totals,
 * is done to others, by hash.
 *
 * @param type - The type of the index's collection
 * @param summary - Whether it is a summary's totals
 * @returns The task's hash
 */
export function movedTaskHash(type: EastTypeValue, summary: boolean): string {
  return computeHash(patchTask(summary ? totalsMoved(type) : entriesMoved(type)));
}
