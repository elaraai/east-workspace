/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The patch that follows a task's program in its execution, whichever it is:
 * the one that makes the output of a task whose output is its first input
 * changed (`output-patch.ts`, #2141), or the one that applies a mutation's delta
 * to its record (`record-launch.ts`, #1990).
 *
 * Every runner asks here which of them an execution has, if either, and stores
 * what the execution leaves by it. Where the patch runs is the runner's own: in
 * the program's process (`staged-patch.ts`), or in a unit after it, over what it
 * left in memory (`patch-memory.ts`).
 *
 * Portable: it reaches nothing of Node.
 *
 * @packageDocumentation
 */

import type { TaskObject } from '@elaraai/e3-types';
import { planLaunch, type MutationLaunch } from '../record-launch.js';
import type { StorageBackend } from '../storage/interfaces.js';
import type { MutationApply } from './interfaces.js';
import { outputPatchOf } from './output-patch.js';
import { UNIT_EMITTED_FILE, unitInputFile, type PatchPlan } from './unit-forms.js';

/** What the patch after a program came to. */
export type ProgramPatched =
  /** The task's output, by its hash. */
  | { readonly kind: 'output'; readonly outputHash: string }
  /** How a mutation's delta was applied. */
  | { readonly kind: 'delta'; readonly apply: MutationApply };

/** The patch after a task's program. */
export interface ProgramPatch {
  /** Whether it makes the task's output. What the program emitted is then not
   *  kept. */
  readonly makesOutput: boolean;
  /** The files of the program's inputs that the patch changes: its host stages
   *  each once, for both, as its manifest and unread. */
  readonly changes: ReadonlySet<string>;
  /**
   * Names everything the patch is given.
   *
   * @returns The plan
   * @throws {Error} When an object it is made of cannot be read, or the record's
   *   state lacks a part.
   */
  readonly plan: () => Promise<PatchPlan<ProgramPatched>>;
}

/** A plan whose answers are said another way. */
function answering<T>(plan: PatchPlan<T>, as: (answer: T) => ProgramPatched): PatchPlan<ProgramPatched> {
  return {
    ...plan,
    refused: (outcome) => {
      const answer = plan.refused(outcome);
      return answer === null ? null : as(answer);
    },
    stored: (manifests) => as(plan.stored(manifests)),
  };
}

/**
 * The patch that follows a task's program.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param task - The task object, which runs whole: neither a unit of a split
 *   task nor a merge has a patch
 * @param inputHashes - Its inputs
 * @param launch - What the delta it emits is applied to, or `null` for a task
 *   that is no mutation's. A task whose output is its first input changed emits
 *   no delta, and what it is given is not looked at
 * @returns The patch, or `null` where nothing follows the program
 *
 * @example
 * ```ts
 * const patch = patchAfter(storage, repo, task, inputHashes, launch);
 * // … the program runs, and leaves `files` …
 * const patched = patch === null ? null : await applyInMemory(storage, repo, { unit, files }, patch.plan, host);
 * ```
 */
export function patchAfter(
  storage: StorageBackend, repo: string, task: TaskObject, inputHashes: readonly string[], launch: MutationLaunch | null,
): ProgramPatch | null {
  if (task.output.kind.type === 'patch') {
    const { fold } = task.output.kind.value;
    return {
      makesOutput: true,
      changes: new Set([unitInputFile(0)]),
      plan: async () => answering(await outputPatchOf(storage, repo, fold, inputHashes), (outputHash) => ({ kind: 'output', outputHash })),
    };
  }
  if (launch === null) return null;
  return {
    makesOutput: false,
    changes: new Set(),
    plan: async () => answering(await planLaunch(storage, repo, launch.targets, UNIT_EMITTED_FILE), (apply) => ({ kind: 'delta', apply })),
  };
}

/** What an execution left, stored. */
export interface ExecutionStored {
  /** Its output, by its hash. */
  readonly outputHash: string;
  /** How its delta was applied; `undefined` for an execution that is no
   *  mutation's. */
  readonly applied: MutationApply | undefined;
}

/**
 * Stores what an execution leaves: what its program wrote, unless the patch
 * after it made the output of that; and what the patch wrote, beside it.
 *
 * @remarks
 * A failure of either is raised once both have settled, so neither is still at
 * work on the execution's files after.
 *
 * @param patch - The patch after its program, or `null` where there is none
 * @param program - Stores what the program wrote
 * @param patched - Stores what the patch wrote, once it has come to something;
 *   `null` where there is none
 * @returns The output, and how the delta was applied
 * @throws Whatever storing either throws: the program's first.
 *
 * @example
 * ```ts
 * const { outputHash, applied } = await storeExecution(patch, () => storeWritten(files), patched);
 * const succeeded = await attempt.recordSuccess(outputHash);
 * if (applied !== undefined) launch!.answered(executionId, applied);
 * ```
 */
export async function storeExecution(
  patch: ProgramPatch | null, program: () => Promise<string>, patched: (() => Promise<ProgramPatched>) | null,
): Promise<ExecutionStored> {
  const storing = patch?.makesOutput === true ? null : program();
  const applying = patched?.();
  await Promise.allSettled([storing, applying]);
  const outputHash = await storing;
  const answer = await applying;
  if (answer?.kind === 'output') return { outputHash: answer.outputHash, applied: undefined };
  if (outputHash === null) throw new Error("nothing made the task's output: the patch after its program came to nothing");
  return { outputHash, applied: answer?.apply };
}
