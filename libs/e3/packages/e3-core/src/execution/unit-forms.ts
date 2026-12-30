/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The units a task runs as, wherever they run.
 *
 * A unit (`UnitType` in `@elaraai/east`) names every file its work needs by a
 * path relative to its directory, and a runner given one does the work,
 * writes its output by the output's kind, and records a result. This module
 * says what those units are: a task object's `run` unit — its program, its
 * inputs and its output kind, with each function and value the kind folds
 * with staged beside them, and each function that runs before the program a step
 * of its own — the `merge` units that assemble what a split
 * task's pieces wrote, a function call's `run` unit, an `intake` unit, and the
 * `patch` that applies what a program emitted — a mutation's delta, or the
 * operations of a task whose output is its first input changed — a step after
 * the program or a unit of its own. It says, too, which file holds what a unit
 * wrote once it has run, and where its time went.
 *
 * Where a unit's files are is its host's: the local runner stages them in a
 * directory on this machine and runs `exec` over it (`units.ts`), and a
 * browser holds them in memory beside the unit it runs in a worker. A host
 * places each object a unit names by the {@link UnitStage} it gives.
 *
 * @packageDocumentation
 */

import { none, some, unitSteps, variant, type Unit, type UnitOutcome, type UnitOutput, type UnitStep, type UnitStepResult } from '@elaraai/east';
import type { Before, ProgramRunnerValue, RunnerValue, TaskObject, TaskOutputKind } from '@elaraai/e3-types';
import { OBJECT_CONCURRENCY, eachAtMost } from '../concurrency.js';
import type { DefaultRunner } from './interfaces.js';

/** A stock runner's wire variant: one that executes units. */
export type StockRunner = Exclude<RunnerValue, { type: 'custom' }>;

/** What a unit says of the runner that executes it: the platform packages it
 *  loads, and how it reads a run unit's inputs. A stock runner's wire variant
 *  holds it, whichever runtime it names. */
export type UnitLoads = StockRunner['value'];

/**
 * What the units of a task or a function load, and how they read their inputs:
 * as the runner its author named says, or, where they named none, the standard
 * library of the runtime that runs it, each collection opened lazily.
 *
 * @param runner - The runner the task or the function is stored with
 * @param byDefault - What its host runs it on where that names none
 *   (`TaskRunner.defaultRunner`)
 * @returns What its units say of their runner
 * @throws {Error} When the runner is the `custom` runtime, which executes no
 *   unit.
 */
export function unitLoadsOf(runner: ProgramRunnerValue, byDefault: DefaultRunner): UnitLoads {
  if (runner.type === 'custom') throw new Error('a unit runs on a stock runner, and the custom runtime runs a command of its own');
  return runner.type === 'default' ? { platforms: [...byDefault.platforms], decode: variant('lazy', null) } : runner.value;
}

/** The unit's own file in its directory, where a host that keeps files writes
 *  it. */
export const UNIT_FILE = 'unit.beast2';

/** The file a unit's result is recorded in, beside the unit. */
export const UNIT_RESULT_FILE = 'result.beast2';

/** The directory a unit's emitted output is written to: an array's, a set's, a
 *  dict's or a changes' one manifest directory, `<dir>/0.beast2`. */
export const UNIT_OUTPUT_DIR = 'output';

/** The manifest of a unit's emitted output. */
export const UNIT_EMITTED_FILE = `${UNIT_OUTPUT_DIR}/0.beast2`;

/** The file a run unit's returned value, or a fold's, is written to. */
const OUTPUT_FILE = 'output.beast2';

/** The file a task's program is placed in. */
const PROGRAM_FILE = 'program.beast2';

/** An intake unit's type file, which holds the type its delivery must name,
 *  and the manifest directory it writes the delivery to. */
export const INTAKE_TYPE_FILE = 'type.beast2';
export const INTAKE_OUTPUT_FILE = 'output.beast2';

/**
 * The file an input of a task is staged at, relative to its unit's directory.
 *
 * @param at - The input's place among those its execution stages
 * @returns The file
 */
export function unitInputFile(at: number): string {
  return `input-${at}.beast2`;
}

/**
 * Places an object a unit reads in the unit's directory, under the name the
 * unit names it by: what a host stages a unit's files with.
 *
 * @param name - The file's name, relative to the unit's directory
 * @param hash - The object it holds
 */
export type UnitStage = (name: string, hash: string) => Promise<void>;

/** A file a unit names, by its name and the object it holds. */
type UnitObject = readonly [name: string, hash: string];

/** Where a program's unit writes what it makes for an output of a kind, and the
 *  files the kind folds with: a dict's `merge` function and a changes', a
 *  fold's `zero` and `combine`. For a patch it is the operations, which the
 *  patch after it takes with its own files ({@link PatchPlan}). */
function outputOf(kind: TaskOutputKind): { output: UnitOutput; files: UnitObject[] } {
  switch (kind.type) {
    case 'value': return { output: variant('value', OUTPUT_FILE), files: [] };
    case 'array': return { output: variant('array', UNIT_OUTPUT_DIR), files: [] };
    case 'set': return { output: variant('set', UNIT_OUTPUT_DIR), files: [] };
    case 'dict':
    case 'changes': return entriesInto(kind.type, UNIT_OUTPUT_DIR, 'merge.beast2', kind.value.merge);
    case 'fold':
      return {
        output: variant('fold', { path: OUTPUT_FILE, zero: 'zero.beast2', combine: 'combine.beast2' }),
        files: [['zero.beast2', kind.value.zero], ['combine.beast2', kind.value.combine]],
      };
    case 'patch': return entriesInto('changes', UNIT_OUTPUT_DIR, 'merge.beast2', none);
  }
}

/** Entries emitted into a directory — a table's rows, or changes to one's, which
 *  may be of any length — and the file of the function that makes one of a
 *  repeated key, where there is one. */
function entriesInto(as: 'dict' | 'changes', dir: string, file: string, merge: Before[number]['merge']): { output: UnitOutput; files: UnitObject[] } {
  return merge.type === 'some'
    ? { output: variant(as, { dir, merge: some(file) }), files: [[file, merge.value]] }
    : { output: variant(as, { dir, merge: none }), files: [] };
}

/** Places files side by side. A host removes the unit's directory where one
 *  fails, so none is placed on past another's failure. */
function place(files: readonly UnitObject[], stage: UnitStage): Promise<void> {
  return eachAtMost(files, OBJECT_CONCURRENCY, ([name, hash]) => stage(name, hash));
}

/**
 * A task's `run` unit: its program, the files its output kind folds with, and
 * the inputs, read as `loads` says (its `decode`) — a piece of a split task's as
 * its whole task's are.
 *
 * @remarks
 * The program, the functions that run before it and the files the kind folds
 * with — a dict's `merge` function, or a fold's `zero` and `combine` — are
 * placed by `stage`.
 *
 * Each function that runs before the program (`BeforeType`) is a `run` step of
 * the one unit, over the inputs, whose Dict the runner sorts in the unit's own
 * directory; and what comes after it, the next of them or the program, is given
 * that Dict ahead of the inputs. The program's step writes the task's output;
 * of a task whose output is its first input changed, the operations that change
 * it, and its host puts the patch that applies them after it (`patchAfter`).
 *
 * @param task - The task object: an East body
 * @param loads - What the unit loads, and how it reads its inputs
 *   ({@link unitLoadsOf} the task's runner)
 * @param inputs - The staged inputs, in the body's parameter order, relative
 *   to the unit's directory
 * @param threads - The threads the runner may use
 * @param fetch - Whether the inputs' segments are left to the host, which
 *   places each as the runner asks for it
 * @param stage - Places each object the unit names
 * @returns The unit
 * @throws {Error} When the task's body is not an East program.
 */
export async function runUnitOf(
  task: TaskObject,
  { platforms, decode }: UnitLoads,
  inputs: readonly string[],
  threads: number,
  fetch: boolean,
  stage: UnitStage,
): Promise<Unit> {
  const body = task.body;
  if (body.type !== 'east') throw new Error(`a run unit runs an East program, and this task's body is a ${body.type}`);
  const { output, files } = outputOf(task.output.kind);
  files.push([PROGRAM_FILE, body.value.program]);

  const steps: UnitStep[] = [];
  let given: string[] = [];
  for (const [at, { program, merge }] of body.value.before.entries()) {
    const dir = `before-${at}`;
    // No table's rows: what comes after it makes the rows of what it emitted.
    const emitted = entriesInto('changes', dir, `${dir}-merge.beast2`, merge);
    files.push([`${dir}.beast2`, program], ...emitted.files);
    steps.push(variant('run', { program: `${dir}.beast2`, inputs: [...given, ...inputs], output: emitted.output, decode }));
    given = [outputFileOf(emitted.output)];
  }
  const run = variant('run', { program: PROGRAM_FILE, inputs: [...given, ...inputs], output, decode });

  await place(files, stage);
  return {
    work: steps.length === 0 ? run : variant('steps', [...steps, run]),
    platforms,
    threads: BigInt(threads),
    fetch,
    result: UNIT_RESULT_FILE,
  };
}

/**
 * A `merge` unit of a split task: parts its pieces wrote, assembled as its
 * output kind says — a set's, a dict's or a changes' merged into one run, over
 * the key range when one is given, or a fold's partials folded in order,
 * starting at its `zero` — and the files the kind folds with, placed by `stage`.
 *
 * @param task - The task object, with a set, dict, changes or fold output
 * @param loads - What the unit loads ({@link unitLoadsOf} the task's runner)
 * @param parts - The staged parts, in piece order, relative to the unit's
 *   directory
 * @param range - The staged key range, or `null` to merge the parts whole
 * @param threads - The threads the runner may use
 * @param fetch - Whether the parts' segments are left to the host, which
 *   places each as the runner asks for it
 * @param stage - Places each object the unit names
 * @returns The unit
 * @throws {Error} When the task's output is a value, an array or a patch, whose
 *   parts no unit merges.
 */
export async function mergeUnitOf(
  task: TaskObject,
  { platforms }: UnitLoads,
  parts: readonly string[],
  range: string | null,
  threads: number,
  fetch: boolean,
  stage: UnitStage,
): Promise<Unit> {
  const kind = task.output.kind;
  if (kind.type === 'value' || kind.type === 'array' || kind.type === 'patch') {
    throw new Error(`a merge unit assembles a set, dict, changes or fold output, and this task's output is ${kind.type}, whose parts no unit merges`);
  }
  const { output, files } = outputOf(kind);
  await place(files, stage);
  return {
    work: variant('merge', {
      parts: [...parts],
      range: range === null ? none : some(range),
      output,
    }),
    platforms,
    threads: BigInt(threads),
    fetch,
    result: UNIT_RESULT_FILE,
  };
}

/**
 * A function call's `run` unit: its program and its arguments, read as `loads`
 * says (its `decode`), whose output is the value the function returns — one
 * blob, or a collection's manifest directory.
 *
 * @param loads - What the unit loads, and how it reads its arguments
 *   ({@link unitLoadsOf} the call's runner)
 * @param program - The program's file, relative to the unit's directory
 * @param inputs - The arguments' files, in the function's parameter order
 * @param output - The file the value is written to
 * @param threads - The threads the runner may use
 * @param fetch - Whether the arguments' segments are left to the host, which
 *   places each as the runner asks for it
 * @returns The unit
 */
export function callUnitOf(
  { platforms, decode }: UnitLoads,
  program: string,
  inputs: readonly string[],
  output: string,
  threads: number,
  fetch: boolean,
): Unit {
  return {
    work: variant('run', {
      program,
      inputs: [...inputs],
      output: variant('value', output),
      decode,
    }),
    platforms,
    threads: BigInt(threads),
    fetch,
    result: UNIT_RESULT_FILE,
  };
}

/**
 * An `intake` unit: a delivered collection, or a run of its segments, taken
 * in as the manifest directory {@link INTAKE_OUTPUT_FILE}, with the type the
 * delivery must hold in {@link INTAKE_TYPE_FILE} beside it.
 *
 * @param input - The delivery, as the unit names it: where it lies, or staged
 *   beside the unit
 * @param segments - The run of its segments to take in, or `null` for all of
 *   it
 * @param threads - The threads the runner may use
 * @returns The unit
 */
export function intakeUnitOf(input: string, segments: { readonly from: number; readonly to: number } | null, threads: number): Unit {
  return {
    work: variant('intake', {
      input,
      type: INTAKE_TYPE_FILE,
      segments: segments === null ? none : some({ from: BigInt(segments.from), to: BigInt(segments.to) }),
      output: INTAKE_OUTPUT_FILE,
    }),
    platforms: [],
    threads: BigInt(threads),
    // A delivery is one file, placed whole before the unit runs.
    fetch: false,
    result: UNIT_RESULT_FILE,
  };
}

/** One job of a `patch`: a stored collection, the operations on it, the fold
 *  they are folded with if any, and where the result goes, each relative to the
 *  unit's directory. */
export type PatchJob = Extract<Unit['work'], { type: 'patch' }>['value']['jobs'][number];

/** One collection a patch may change. */
export interface PatchedCollection {
  /** The manifest it holds, which the patch's host places at
   *  {@link PatchJob.base}, unread. */
  readonly base: string;
  /** What the patch does to it, naming its files relative to the unit's
   *  directory. */
  readonly job: PatchJob;
}

/**
 * What the patch after a program is given, and what is answered for what it
 * comes to: a mutation's answer is its record's (`LaunchPlan`), and a task's
 * whose output is its first input changed is that output (`outputPatchOf`).
 */
export interface PatchPlan<T> {
  /** The collections, in the order the first refusal is answered in. */
  readonly jobs: readonly PatchedCollection[];
  /** The functions its operations are folded with, by the files the jobs name
   *  them by: each an IR this process keeps, to be read and not changed. */
  readonly folds: ReadonlyMap<string, Uint8Array>;
  /**
   * The answer where the operations are refused.
   *
   * @param outcome - How the patch's unit ended
   * @returns The answer, or `null` where the execution fails with the unit
   */
  refused(outcome: UnitOutcome): T | null;
  /**
   * The answer once the output of every job that changed is stored.
   *
   * @param manifests - The new manifest of each, by its place among the jobs
   * @returns The answer
   */
  stored(manifests: ReadonlyMap<number, string>): T;
  /**
   * What the patch was applied to, as the log of an execution that failed says
   * it: each job by the place a runner's refusal names it by, and its
   * collection.
   *
   * @returns The jobs, in one line
   */
  said(): string;
}

/**
 * A program's unit with a `patch` after it, which applies what the program
 * emitted ({@link UNIT_EMITTED_FILE}) in the same process: a mutation's launch,
 * or a task's whose output is its first input changed.
 *
 * @remarks
 * Its segments are left to the host, which places each as the runner asks for
 * it, whatever the store: a patch reads only those its operations land in, and
 * placing every segment of every index would cost with the record rather than
 * with the change. One placed before the unit runs is not asked for.
 *
 * @param unit - The program's unit
 * @param jobs - The patch's jobs, in the order a refusal is answered in
 * @returns The unit of both
 */
export function patchedUnitOf(unit: Unit, jobs: readonly PatchJob[]): Unit {
  return { ...unit, work: variant('steps', [...unitSteps(unit.work), variant('patch', { jobs: [...jobs] })]), fetch: true };
}

/**
 * A `patch` unit of its own: each job's operations applied to its stored
 * collection, for a host whose units cannot wait for a segment, and so cannot
 * patch in the unit that writes the operations.
 *
 * @param jobs - The jobs, in the order a refusal is answered in
 * @param threads - The threads the runner may use
 * @param fetch - Whether the collections' segments are left to the host, which
 *   places each as the runner asks for it
 * @returns The unit
 */
export function patchUnitOf(jobs: readonly PatchJob[], threads: number, fetch: boolean): Unit {
  return {
    work: variant('patch', { jobs: [...jobs] }),
    // A patch calls no platform function
    platforms: [],
    threads: BigInt(threads),
    fetch,
    result: UNIT_RESULT_FILE,
  };
}

/** Where an output of a kind is, once written: the file a value or a fold is, or
 *  the manifest of a collection's one manifest directory. */
function outputFileOf(output: UnitOutput): string {
  switch (output.type) {
    case 'value': return output.value;
    case 'fold': return output.value.path;
    case 'array':
    case 'set': return `${output.value}/0.beast2`;
    case 'dict':
    case 'changes': return `${output.value.dir}/0.beast2`;
  }
}

/**
 * The file a unit's output is in once it has run, relative to the unit's
 * directory: one blob, or a manifest directory's manifest, its segments in
 * `<file>.segments/`. An array, a set and a dict are always there, the empty
 * collection when nothing was emitted.
 *
 * @remarks
 * A `patch` step has no one output: each of its jobs wrote its own, at the path
 * the job names, a manifest directory holding only the segments the job made.
 * So a unit of several steps answers what its last step but a patch wrote: of a
 * mutation's, the changes its patch applied. What a patch left is its plan's to
 * answer ({@link PatchPlan.stored}).
 *
 * @param unit - The unit, which has run
 * @returns The file
 * @throws {Error} When every step of the unit is a patch.
 */
export function unitOutputOf(unit: Unit): string {
  for (const step of [...unitSteps(unit.work)].reverse()) {
    if (step.type === 'intake') return step.value.output;
    if (step.type !== 'patch') return outputFileOf(step.value.output);
  }
  throw new Error('a patch unit writes an output for each of its jobs, not one');
}

/**
 * Every path a unit writes, relative to its directory: each step's output, with
 * the segments or the sorted runs beside it, and the unit's result. What a host
 * removes before it runs the unit again, since a runner writes only where
 * nothing is.
 *
 * @param unit - The unit
 * @returns The files and directories, whether or not the unit has written them
 */
export function unitWritesOf(unit: Unit): string[] {
  const file = (name: string): string[] => [name, `${name}.segments`];
  const dir = (name: string): string[] => [name, `${name}.runs`];
  const written = unitSteps(unit.work).flatMap((step): string[] => {
    if (step.type === 'intake') return file(step.value.output);
    if (step.type === 'patch') return step.value.jobs.flatMap((job) => file(job.output));
    const { output } = step.value;
    switch (output.type) {
      case 'value': return file(output.value);
      case 'fold': return file(output.value.path);
      case 'array':
      case 'set': return dir(output.value);
      case 'dict':
      case 'changes': return dir(output.value.dir);
    }
  });
  return [...written, unit.result];
}

/** What an execution's log calls each kind of step. */
const STEP_NAMES = { run: 'its program', merge: 'the merge', intake: 'the intake', patch: 'the patch' } as const;

/** A time, as an execution's log says it. */
const said = (ms: number): string => `${ms.toFixed(1)} ms`;

/**
 * Where a unit's time went, a step at a time, as an execution's log says it.
 *
 * @param unit - The unit, which has run
 * @param steps - What its runner recorded of each step it began
 * @returns The steps it began, in order, or `null` where it began none
 *
 * @example
 * ```ts
 * stepsSaid(unit, result.steps);
 * // "its program took 10.2 ms (load 1.1, compile 2.0, execute 5.9, output 1.2); the patch took 9.0 ms (…)"
 * ```
 */
export function stepsSaid(unit: Unit, steps: readonly UnitStepResult[]): string | null {
  if (steps.length === 0) return null;
  const work = unitSteps(unit.work);
  return steps.map(({ timings }, at) => {
    const { load, compile, execute, output } = timings;
    const phases = Object.entries({ load, compile, execute, output }).map(([phase, ms]) => `${phase} ${ms.toFixed(1)}`);
    // A run that another follows is a function that runs before the program
    const { type } = work[at]!;
    const name = type === 'run' && work[at + 1]?.type === 'run' ? 'a function before its program' : STEP_NAMES[type];
    return `${name} took ${said(load + compile + execute + output)} (${phases.join(', ')})`;
  }).join('; ');
}
