/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A task whose output is its first input changed (`TaskOutputKindType`'s
 * `patch`): the patch that makes its output, and how the output is looked for
 * before its execution is recorded a success (#2141).
 *
 * The task's program takes the collection as its first parameter, as it takes
 * every input, does not read it, and emits the operations on it. The patch after
 * the program (`program-patch.ts`) applies them. The collection is staged once,
 * for both, and unread, so the execution reads what it changes and not what the
 * collection holds.
 *
 * Portable: it reaches nothing of Node.
 *
 * @packageDocumentation
 */

import { none, some, variant } from '@elaraai/east';
import type { TaskObject, TaskOutputKind } from '@elaraai/e3-types';
import { touchReachable } from '../gc-graph.js';
import { keptObject } from '../memo.js';
import type { StorageBackend } from '../storage/interfaces.js';
import { UNIT_EMITTED_FILE, unitInputFile, type PatchPlan } from './unit-forms.js';

/** The file of the function a patch's operations are folded with. */
const FOLD_FILE = 'fold.beast2';

/** The manifest directory's manifest the patch writes. */
const PATCHED_FILE = 'patched.beast2';

/** An object as its bytes: a fold is read by its runner alone. */
const asBytes = (bytes: Uint8Array): Uint8Array => bytes;

/** The input the output is made of, of a task whose output is its first input
 *  changed. */
function changedInput(inputHashes: readonly string[]): string {
  const base = inputHashes[0];
  if (base === undefined) throw new Error("the task's output is its first input changed, and it has no input");
  return base;
}

/**
 * The patch that makes a task's output of its first input.
 *
 * @remarks
 * Its host stages the first input for the patch, at the file the program's unit
 * names it by, and every other as it does any task's. A patch that changes
 * nothing leaves the input it was given. One whose operations the collection
 * refuses fails the execution, which its runner's exit code tells from any other
 * failure (`UNIT_REFUSED_EXIT_CODE`).
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param fold - The function its operations are folded with, by its hash, as the
 *   task's output kind says
 * @param inputHashes - The task's inputs
 * @returns The patch, whose answer is the output's hash
 * @throws {Error} When the task has no input, or its fold cannot be read.
 *
 * @example
 * ```ts
 * const plan = await outputPatchOf(storage, repo, kind.value.fold, inputHashes);
 * const unit = patchedUnitOf(program, plan.jobs.map(({ job }) => job));
 * ```
 */
export async function outputPatchOf(
  storage: StorageBackend, repo: string, fold: Extract<TaskOutputKind, { type: 'patch' }>['value']['fold'], inputHashes: readonly string[],
): Promise<PatchPlan<string>> {
  const base = changedInput(inputHashes);
  return {
    jobs: [{
      base,
      job: {
        base: unitInputFile(0),
        ops: variant('file', UNIT_EMITTED_FILE),
        fold: fold.type === 'some' ? some(FOLD_FILE) : none,
        output: PATCHED_FILE,
      },
    }],
    folds: new Map(fold.type === 'some' ? [[FOLD_FILE, await keptObject(storage, repo, fold.value, asBytes)]] : []),
    refused: () => null,
    stored: (manifests) => manifests.get(0) ?? base,
    said: () => `it changes the task's first input, ${base}`,
  };
}

/** The execution an output is of. */
export interface OutputOf {
  /** Its task. */
  readonly task: TaskObject;
  /** Its inputs, in order. */
  readonly inputHashes: readonly string[];
}

/**
 * Looks for everything an execution's output names, and re-references it: what
 * a host whose work ran elsewhere asks before it records a success.
 *
 * @remarks
 * An output that is the first input changed names that input's own segments but
 * for the few the execution wrote. Those are not looked for
 * (`TouchReachableOptions.held`), so the look costs what the execution wrote,
 * and not what the collection holds. They are there but where the input lacked
 * one itself, which its execution, reading only what it changes, does not find.
 * So whoever is to name the output in a ref looks for all of it first, as a
 * load does before it commits (`record-load.ts`), and has it made again, by
 * `force`, where something is gone.
 *
 * Only while the execution's record keeps its input or its output from gc:
 * recorded running, by the host about to record how it ended, or a success.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param of - The execution
 * @param outputHash - Its output
 * @returns true when the store holds every object the output names, but for those
 *   its first input does; and false, once one is found gone
 * @throws {GcReadError} When an object cannot be read for a reason other than its
 *   absence, or names other objects and does not decode.
 *
 * @example
 * ```ts
 * if (!await touchOutput(storage, repo, { task, inputHashes }, outputHash)) throw new Error('the output is not whole');
 * await attempt.recordSuccess(outputHash);
 * ```
 */
export function touchOutput(storage: StorageBackend, repo: string, of: OutputOf, outputHash: string): Promise<boolean> {
  return touchReachable(storage, repo, [outputHash], of.task.output.kind.type === 'patch' ? { held: [changedInput(of.inputHashes)] } : {});
}
