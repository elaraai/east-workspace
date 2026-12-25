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
 * with staged beside them, and a two-pass program's two functions a step each —
 * the `merge` units that assemble what a split
 * task's pieces wrote, a function call's `run` unit, an `intake` unit, and the
 * `patch` a mutation's delta is applied by, a step after its program or a unit
 * of its own. It says, too, which file holds what a unit wrote once it has run,
 * and where its time went.
 *
 * Where a unit's files are is its host's: the local runner stages them in a
 * directory on this machine and runs `exec` over it (`units.ts`), and a
 * browser holds them in memory beside the unit it runs in a worker. A host
 * places each object a unit names by the {@link UnitStage} it gives.
 *
 * @packageDocumentation
 */

import { none, some, unitSteps, variant, type Unit, type UnitOutput, type UnitStep, type UnitStepResult } from '@elaraai/east';
import type { RunnerValue, TaskObject, TaskOutputKind, TwoPassProgram } from '@elaraai/e3-types';
import { OBJECT_CONCURRENCY, eachAtMost } from '../concurrency.js';
import { ObjectCorruptError } from '../errors.js';
import type { StorageBackend } from '../storage/interfaces.js';
import { heldTwoPassOf, twoPassOf, type ProgramRead } from './programs.js';

/** A stock runner's wire variant: one that executes units. */
export type StockRunner = Exclude<RunnerValue, { type: 'custom' }>;

/** The unit's own file in its directory, where a host that keeps files writes
 *  it. */
export const UNIT_FILE = 'unit.beast2';

/** The file a unit's result is recorded in, beside the unit. */
export const UNIT_RESULT_FILE = 'result.beast2';

/** The directory a unit's emitted output is written to: an array's, a set's or
 *  a dict's one manifest directory, `<dir>/0.beast2`. */
export const UNIT_OUTPUT_DIR = 'output';

/** The manifest of a unit's emitted output. */
export const UNIT_EMITTED_FILE = `${UNIT_OUTPUT_DIR}/0.beast2`;

/** The file a run unit's returned value, or a fold's, is written to. */
const OUTPUT_FILE = 'output.beast2';

/** The file a task's program is placed in. */
const PROGRAM_FILE = 'program.beast2';

/** The directory what a two-pass program's first function emits is written to,
 *  which its second goes over. */
const WRITTEN_DIR = 'written';

/** An intake unit's type file, which holds the type its delivery must name,
 *  and the manifest directory it writes the delivery to. */
export const INTAKE_TYPE_FILE = 'type.beast2';
export const INTAKE_OUTPUT_FILE = 'output.beast2';

/**
 * Places an object a unit reads in the unit's directory, under the name the
 * unit names it by: what a host stages a unit's files with.
 *
 * @param name - The file's name, relative to the unit's directory
 * @param hash - The object it holds
 * @returns Reads the file it placed: its first bytes, or all of it
 */
export type UnitStage = (name: string, hash: string) => Promise<ProgramRead>;

/** A file a unit names, by its name and the object it holds. */
type UnitObject = readonly [name: string, hash: string];

/** A unit, and the stock runner that executes it. */
export interface UnitForm {
  /** The unit. */
  readonly unit: Unit;
  /** The runner that executes it. */
  readonly runner: StockRunner;
}

/** Where a unit writes an output of a kind, and the files the kind folds
 *  with: a dict's `merge` function, a fold's `zero` and `combine`. */
function outputOf(kind: TaskOutputKind): { output: UnitOutput; files: UnitObject[] } {
  switch (kind.type) {
    case 'value': return { output: variant('value', OUTPUT_FILE), files: [] };
    case 'array': return { output: variant('array', UNIT_OUTPUT_DIR), files: [] };
    case 'set': return { output: variant('set', UNIT_OUTPUT_DIR), files: [] };
    case 'dict': return dictInto(UNIT_OUTPUT_DIR, 'merge.beast2', kind.value.merge);
    case 'fold':
      return {
        output: variant('fold', { path: OUTPUT_FILE, zero: 'zero.beast2', combine: 'combine.beast2' }),
        files: [['zero.beast2', kind.value.zero], ['combine.beast2', kind.value.combine]],
      };
  }
}

/** A Dict emitted into a directory, and the file of the function that makes one
 *  of a repeated key, where there is one. */
function dictInto(dir: string, file: string, merge: TwoPassProgram['first']['merge']): { output: UnitOutput; files: UnitObject[] } {
  return merge.type === 'some'
    ? { output: variant('dict', { dir, merge: some(file) }), files: [[file, merge.value]] }
    : { output: variant('dict', { dir, merge: none }), files: [] };
}

/** Places files in the order given, each once the one before it is there. */
async function placeInTurn(files: readonly UnitObject[], stage: UnitStage): Promise<void> {
  for (const [name, hash] of files) await stage(name, hash);
}

/** Places files side by side. A host removes the unit's directory where one
 *  fails, so none is placed on past another's failure. */
function placeTogether(files: readonly UnitObject[], stage: UnitStage): Promise<void> {
  return eachAtMost(files, OBJECT_CONCURRENCY, ([name, hash]) => stage(name, hash));
}

/**
 * A task's `run` unit: its program, the files its output kind folds with, and
 * the inputs, read as the task's runner says (its `decode`) — a piece of a
 * split task's as its whole task's are.
 *
 * @remarks
 * The program and the files the kind folds with are placed by `stage`, the
 * files the kind folds with first: a dict's `merge` function, or a fold's
 * `zero` and `combine`.
 *
 * A two-pass program (`TwoPassProgramType`), which only a dict's task may name,
 * is two `run` steps of the one unit: its first function over the inputs, whose
 * Dict the runner sorts in the unit's own directory, and then its second, over
 * that Dict and the inputs it names, which writes the task's output.
 *
 * Which of the two a program is, the head of the file a host placed says, so no
 * task's program is read from the store again to learn it. A process that knows
 * already ({@link twoPassOf}) places a two-pass program's functions at once,
 * beside what the output folds with.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param task - The task object: an East body, on a stock runner
 * @param inputs - The staged inputs, in the body's parameter order, relative
 *   to the unit's directory
 * @param threads - The threads the runner may use
 * @param fetch - Whether the inputs' segments are left to the host, which
 *   places each as the runner asks for it
 * @param stage - Places each object the unit names
 * @returns The unit, and its runner
 * @throws {Error} When the task's body is a command, or its runner is the
 *   `custom` runtime, which executes no unit.
 * @throws {ObjectCorruptError} When the program is tagged as a two-pass one and
 *   does not read as one, or names an input the task has not. A host records
 *   the execution `error`.
 */
export async function runUnitOf(
  storage: StorageBackend,
  repo: string,
  task: TaskObject,
  inputs: readonly string[],
  threads: number,
  fetch: boolean,
  stage: UnitStage,
): Promise<UnitForm> {
  const runner = task.runner;
  const body = task.body;
  if (body.type !== 'east' || runner.type === 'custom') {
    throw new Error('a run unit runs an East program on a stock runner');
  }
  const { program } = body.value;
  const { decode } = runner.value;
  const { output, files } = outputOf(task.output.kind);
  const unitOf = (work: Unit['work']): UnitForm => ({
    unit: { work, platforms: runner.value.platforms, threads: BigInt(threads), fetch, result: UNIT_RESULT_FILE },
    runner,
  });

  // Only a program that emits a Dict may be two functions
  const held = task.output.kind.type === 'dict' ? heldTwoPassOf(storage, repo, program) : null;
  if (held !== undefined && held !== null) {
    const passes = passesOf(program, held, inputs, output, decode);
    await placeTogether([...files, ...passes.files], stage);
    return unitOf(variant('steps', passes.steps));
  }
  await placeInTurn(files, stage);
  const placed = await stage(PROGRAM_FILE, program);
  const found = held === null ? null : await twoPassOf(storage, repo, program, placed);
  if (found !== null) {
    const passes = passesOf(program, found, inputs, output, decode);
    await placeTogether(passes.files, stage);
    return unitOf(variant('steps', passes.steps));
  }
  return unitOf(variant('run', { program: PROGRAM_FILE, inputs: [...inputs], output, decode }));
}

/** A two-pass program as steps: its first function over the task's inputs, and
 *  its second over what that emitted and the inputs it names; and the files the
 *  two name. */
function passesOf(
  hash: string, { first, second }: TwoPassProgram, inputs: readonly string[], output: UnitOutput, decode: StockRunner['value']['decode'],
): { steps: UnitStep[]; files: UnitObject[] } {
  const taken = second.inputs.map(Number);
  const missing = taken.find((at) => inputs[at] === undefined);
  if (missing !== undefined) throw new ObjectCorruptError(hash, `its second function takes input ${missing} of a task that has ${inputs.length}`);
  const written = dictInto(WRITTEN_DIR, 'first-merge.beast2', first.merge);
  return {
    steps: [
      variant('run', { program: 'first.beast2', inputs: [...inputs], output: written.output, decode }),
      variant('run', { program: 'second.beast2', inputs: [`${WRITTEN_DIR}/0.beast2`, ...taken.map((at) => inputs[at]!)], output, decode }),
    ],
    files: [['first.beast2', first.program], ['second.beast2', second.program], ...written.files],
  };
}

/**
 * A `merge` unit of a split task: parts its pieces wrote, assembled as its
 * output kind says — a set's or a dict's merged into one run, over the key
 * range when one is given, or a fold's partials folded in order, starting at
 * its `zero` — and the files the kind folds with, placed by `stage`.
 *
 * @param task - The task object: on a stock runner, with a set, dict or fold
 *   output
 * @param parts - The staged parts, in piece order, relative to the unit's
 *   directory
 * @param range - The staged key range, or `null` to merge the parts whole
 * @param threads - The threads the runner may use
 * @param fetch - Whether the parts' segments are left to the host, which
 *   places each as the runner asks for it
 * @param stage - Places each object the unit names
 * @returns The unit, and its runner
 * @throws {Error} When the task's runner is the `custom` runtime, or its output
 *   is a value or an array, whose parts no unit merges.
 */
export async function mergeUnitOf(
  task: TaskObject,
  parts: readonly string[],
  range: string | null,
  threads: number,
  fetch: boolean,
  stage: UnitStage,
): Promise<UnitForm> {
  const runner = task.runner;
  if (runner.type === 'custom') {
    throw new Error('a merge unit runs on a stock runner');
  }
  const kind = task.output.kind;
  if (kind.type === 'value' || kind.type === 'array') {
    throw new Error(`a merge unit assembles a set, dict or fold output, and this task's output is ${kind.type}, whose parts no unit merges`);
  }
  const { output, files } = outputOf(kind);
  await placeInTurn(files, stage);
  const unit: Unit = {
    work: variant('merge', {
      parts: [...parts],
      range: range === null ? none : some(range),
      output,
    }),
    platforms: runner.value.platforms,
    threads: BigInt(threads),
    fetch,
    result: UNIT_RESULT_FILE,
  };
  return { unit, runner };
}

/**
 * A function call's `run` unit: its program and its arguments, read as the
 * runner says (its `decode`), whose output is the value the function returns
 * — one blob, or a collection's manifest directory.
 *
 * @param runner - The stock runner
 * @param program - The program's file, relative to the unit's directory
 * @param inputs - The arguments' files, in the function's parameter order
 * @param output - The file the value is written to
 * @param threads - The threads the runner may use
 * @param fetch - Whether the arguments' segments are left to the host, which
 *   places each as the runner asks for it
 * @returns The unit
 */
export function callUnitOf(
  runner: StockRunner,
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
      decode: runner.value.decode,
    }),
    platforms: runner.value.platforms,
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

/**
 * A program's unit with a `patch` after it, which applies what the program
 * emitted ({@link UNIT_EMITTED_FILE}): a mutation's launch, one process for
 * both.
 *
 * @remarks
 * Its segments are left to the host, which places each as the runner asks for
 * it, whatever the store: a patch reads only those its operations land in, and
 * placing every segment of every index would cost with the record rather than
 * with the change. One placed before the unit runs is not asked for.
 *
 * @param form - The program's unit, and its runner
 * @param jobs - The patch's jobs, in the order a refusal is answered in
 * @returns The unit, and its runner
 */
export function patchedUnitOf({ unit, runner }: UnitForm, jobs: readonly PatchJob[]): UnitForm {
  return { runner, unit: { ...unit, work: variant('steps', [...unitSteps(unit.work), variant('patch', { jobs: [...jobs] })]), fetch: true } };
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
    case 'dict': return `${output.value.dir}/0.beast2`;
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
 * mutation's, the changes its patch applied.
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
      case 'dict': return dir(output.value.dir);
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
    // The one run that follows another is a two-pass program's second function
    const { type } = work[at]!;
    const name = type === 'run' && at > 0 ? 'its second pass' : STEP_NAMES[type];
    return `${name} took ${said(load + compile + execute + output)} (${phases.join(', ')})`;
  }).join('; ');
}
