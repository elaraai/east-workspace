/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The loop driver: a task whose body is a loop (`e3.for`, `e3.while`), run a
 * step at a time, and the task that collects what a loop's steps added.
 *
 * A loop's body is a small dataflow: tasks, each an ordinary task object, and
 * where each input of each comes from — the loop's own inputs, the step's
 * state, item and index, or another task of the step. The driver runs it once
 * per step, in order: each step reads the state the step before it left, and
 * within a step every task whose inputs are ready runs at once. A loop with a
 * condition runs its condition's task before each step, and ends when it
 * answers `false`, or at its bound.
 *
 * A step is a unit of the loop's task, as a piece is a unit of a split
 * task's: an execution recorded under the loop's task and the step's inputs —
 * the state it runs from, its item, its index when a task of it reads the
 * index, and the loop inputs its tasks read — whose output is a `$step`
 * object naming the state it left, what it added, and the executions of its
 * tasks. So a step is found in the cache by what it read, never by the
 * collection its item came from: a longer collection runs only the new steps,
 * and a changed item runs from its step on, until a step leaves the state it
 * left before. Each step task is cached too, on its own task and inputs, so a
 * step that stopped half way is taken up at the task that did not finish.
 *
 * The loop's own execution is recorded `running` while its steps run, under
 * the owner its driver names. It lists its steps as it runs them (`$steps`):
 * each step is listed before it runs, and each task of it before it runs, and
 * the list is named by the execution's plan pointer, as a split task's stage
 * is. So gc finds every step of a loop in flight, and the tasks its step in
 * flight has finished, however long the loop runs. A step the cache holds
 * runs nothing, and is listed with the list's next write, so a walk over
 * steps an earlier execution left writes a list for every 128 of them, not
 * one a step. Its `success` names the same list, and the pointer is then let
 * go. Its output is the state its last step left: the very object that
 * step's task wrote.
 *
 * A step the cache holds ran with its condition true, and a condition is a
 * function of what the step is found by, so a step found there is not checked
 * again: a loop taken up, or run over a longer bound, runs its condition only
 * where a step is new.
 *
 * The task that collects a loop's steps reads the list the loop's own
 * execution left, and each step's part from the step's record. When the cache
 * no longer holds the loop's run, or one of its steps, it walks the same steps
 * of the same loop over the same inputs instead, running what is gone, so what
 * it collects depends on nothing but the cache. It then assembles the steps'
 * parts through the engine, as a split task's pieces' outputs are assembled
 * (`SplitTask.open`).
 *
 * The driver runs wherever its caller does: it reaches storage through the
 * storage interfaces, and runs a step's task through the executor its caller
 * gives — the runner's own execution of a task, with its cache probe, its body
 * and, for a task whose work is split, the engine.
 *
 * @packageDocumentation
 */

import { BooleanType, IntegerType, decodeBeast2For, encodeBeast2For, none, some, variant } from '@elaraai/east';
import {
  LOOP_STEPS_KIND,
  LOOP_STEPS_PER_OBJECT,
  LOOP_STEP_KIND,
  decodeLoopStep,
  decodeLoopSteps,
  decodeTaskObject,
  encodeLoopStep,
  encodeLoopSteps,
  pathToString,
  type ExecutionOwner,
  type LoopBody,
  type LoopSource,
  type LoopStepExecution,
  type LoopStepStart,
  type LoopStepTask,
  type PartitionProgress,
  type TaskObject,
} from '@elaraai/e3-types';
import { OBJECT_CONCURRENCY, eachAtMost } from '../concurrency.js';
import { inputsHash } from '../executions.js';
import { uuidv7 } from '../uuid.js';
import type { StorageBackend } from '../storage/interfaces.js';
import { openDatasetObject, readDatasetWhole } from '../dataset-open.js';
import { ExecutionAttempt } from './attempt.js';
import { probeExecutionCache, type ExecuteOptions, type ExecutionIds, type ExecutionResult } from './cache.js';
import { NO_OWNER, executeSplitTask, settledAs, type SplitTaskDriver, type UnitExecutor } from './engine.js';
import type { ExecutionLiveness, SplitScope } from './interfaces.js';
import { collectionItems } from './pieces.js';

/** The first of a step unit's inputs as its execution records them — then the
 *  state it runs from, its item, its index and the loop inputs its tasks read
 *  — so no step shares an identity with the loop's own execution. */
const STEP_UNIT = 'step';

/**
 * The most steps a loop runs: a loop over a longer collection, or bounded
 * above it, is refused as it starts, naming the number. A guard against a
 * loop that runs away, as {@link MAX_FOR_EACH_UNITS} guards a fan-out: at a
 * second a step, 100,000 steps are some 28 hours.
 */
export const MAX_LOOP_STEPS = 100_000;

/** Why a loop's execution is recorded `cancelled`. */
const CANCELLED = "cancelled: e3 stopped the loop's steps because the run was aborted";

/** An error's message. */
function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Whether a task is a loop: its body is a small dataflow, run once per step.
 *
 * @param task - The task object
 * @returns Whether {@link executeLoopTask} runs it
 */
export function isLoopTask(task: TaskObject): boolean {
  return task.body.type === 'loop';
}

/**
 * Whether a task collects what a loop's steps added.
 *
 * @param task - The task object
 * @returns Whether {@link executeCollectTask} runs it
 */
export function isCollectTask(task: TaskObject): boolean {
  return task.body.type === 'collect';
}

/**
 * Whether a unit's inputs, as its execution records them, are a step's of a
 * loop: they begin with the step's tag.
 *
 * @param inputHashes - The inputs a unit's execution record names
 * @returns Whether they are a step unit's
 */
export function isStepUnitInputs(inputHashes: readonly string[]): boolean {
  return inputHashes[0] === STEP_UNIT;
}

/** What a task of a step is run under. */
export interface StepTaskOptions {
  /** The task's name, as a log and a rule name it: `<loop>.<task>`. */
  readonly taskName: string;
  /** The execution of the loop the task runs in: one scope for every step. */
  readonly loopScope: SplitScope;
  /** Whether the task runs again though the cache holds its result. */
  readonly force: boolean;
  /** Hears each unit of the task, when its work is split, as it starts and as
   *  it succeeds: the task's name within the loop is on each. */
  readonly onPartitionProgress?: (progress: PartitionProgress) => void;
  /** Whether any stock runtime may run the task in place of the one it names
   *  (`TaskExecuteOptions.anyRuntime`): a loop's condition, which `e3.while`
   *  refused a platform call and an async body in, so every runtime runs it
   *  alike. Absent for a step's own tasks. */
  readonly anyRuntime?: boolean;
}

/**
 * Runs one task of a step: the runner's own execution of a task — its cache
 * probe, its body and, for a task whose work is split, the engine — under the
 * options of the loop's own execution, with those a step's task takes in place
 * of them.
 *
 * @param taskHash - The step task's task object
 * @param inputHashes - Its inputs, in its parameter order
 * @param options - Its name, the loop's scope, and whether it is forced
 * @returns The task's execution
 */
export type StepTaskExecutor = (taskHash: string, inputHashes: string[], options: StepTaskOptions) => Promise<ExecutionResult>;

/** How a driver runs a loop ({@link executeLoopTask}). */
export interface LoopDriver {
  /** The owner the loop's own execution is recorded under while its steps
   *  run, or `null` for none (see `SplitTask.open`). */
  readonly owner: ExecutionOwner | null;
  /** Whether a step recorded `running` can still finish, as the runner that
   *  started it judges it, for each step's probe of the execution cache. */
  readonly executionAlive: ExecutionLiveness;
}

/**
 * What is wrong with a loop's body, when it cannot be run: a position that
 * names no input or no task, a step with no task, a task that reads one after
 * it, or an item where the loop runs over no collection.
 *
 * @param task - The loop's task object
 * @param loop - Its body
 * @returns The defect, or `null` for a body that can be run
 */
function loopDefect(task: TaskObject, loop: LoopBody): string | null {
  const inputs = BigInt(task.inputs.length);
  const input = (at: bigint, what: string): string | null =>
    at >= 0n && at < inputs ? null : `${what} is input ${at}, and the loop has ${inputs}`;
  if ((loop.over.type === 'some') === (loop.max.type === 'some')) {
    return 'it runs over a collection or up to a bound, one of the two';
  }
  const positions = input(loop.state, 'its first state')
    ?? (loop.over.type === 'some' ? input(loop.over.value, 'the collection it runs over') : null)
    ?? (loop.max.type === 'some' ? input(loop.max.value, 'its bound') : null);
  if (positions !== null) return positions;
  const count = BigInt(loop.tasks.length);
  if (count === 0n) return 'its step has no task';
  if (loop.next < 0n || loop.next >= count) return `its next state is task ${loop.next}, and its step has ${count}`;
  if (loop.part.type === 'some' && (loop.part.value < 0n || loop.part.value >= count)) {
    return `its step's output is task ${loop.part.value}, and its step has ${count}`;
  }
  const sources = (stepTask: LoopStepTask, before: bigint): string | null => {
    for (const source of stepTask.inputs) {
      if (source.type === 'input') {
        const defect = input(source.value, `an input of task '${stepTask.name}'`);
        if (defect !== null) return defect;
      } else if (source.type === 'item' && loop.over.type === 'none') {
        return `task '${stepTask.name}' reads the step's item, and the loop runs over no collection`;
      } else if (source.type === 'task' && (source.value < 0n || source.value >= before)) {
        return `task '${stepTask.name}' reads task ${source.value}, which does not run before it`;
      }
    }
    return null;
  };
  // The condition runs before the step's tasks, and reads none of them
  if (loop.condition.type === 'some') {
    const defect = sources(loop.condition.value, 0n);
    if (defect !== null) return defect;
  }
  for (const [at, stepTask] of loop.tasks.entries()) {
    const defect = sources(stepTask, BigInt(at));
    if (defect !== null) return defect;
  }
  return null;
}

/**
 * The name a loop's step tasks are named after: the loop's task's, read from
 * where its output is kept, so the loop and the task that collects its steps
 * name them alike.
 *
 * @param task - The loop's task object
 * @param fallback - The name its caller knows it by, for a loop whose output
 *   has no path
 * @returns The name
 */
function loopNameOf(task: TaskObject, fallback: string | undefined): string {
  const path = task.output.path;
  if (path.length === 3 && path[0]!.type === 'field' && path[0]!.value === 'tasks' && path[1]!.type === 'field') return path[1]!.value;
  return fallback ?? 'loop';
}

/** One step of a loop, as its walk found it. */
interface WalkedStep {
  /** The step's index, from 0. */
  readonly index: number;
  /** The step unit's inputs hash, by which its execution is recorded. */
  readonly inputs: string;
  /** The state the step left. */
  readonly state: string;
  /** What the step added to the collected output; `null` for a loop that
   *  collects none. */
  readonly part: string | null;
}

/** How a walk of a loop's steps ended. */
type WalkEnd =
  /** Every step ran: the loop ran out of items (`steps`), its condition
   *  answered `false`, or it reached its bound (`max`). */
  | { readonly kind: 'done'; readonly state: string; readonly why: 'steps' | 'condition' | 'max'; readonly count: number; readonly peakBytes?: number }
  /** A task of a step did not succeed. */
  | { readonly kind: 'stopped'; readonly step: number; readonly task: string; readonly result: ExecutionResult; readonly peakBytes?: number }
  /** The run was aborted. */
  | { readonly kind: 'cancelled' };

/** A walk of a loop's steps: the loop, its inputs, and how its tasks run. */
interface Walk {
  readonly storage: StorageBackend;
  readonly repo: string;
  /** The loop's task object's hash, which its step units are recorded under. */
  readonly loopHash: string;
  /** The loop's task object. */
  readonly task: TaskObject;
  /** Its body. */
  readonly loop: LoopBody;
  /** Its name, which each step task is named after. */
  readonly name: string;
  /** Its input hashes. */
  readonly inputHashes: readonly string[];
  readonly signal: AbortSignal | undefined;
  /** Whether every step, and every task of it, runs again though the cache
   *  holds its result. */
  readonly force: boolean;
  /** Whether the walk says only what it ran: the walk of the task that
   *  collects the steps, which expects each in the cache. */
  readonly quiet: boolean;
  readonly run: StepTaskExecutor;
  readonly alive: ExecutionLiveness;
  readonly scope: SplitScope;
  /** Appends a line to the log of the execution that walks. */
  readonly log: (line: string) => void;
  readonly onProgress: ((progress: PartitionProgress) => void) | undefined;
  /** Where the walk lists each step, and each execution of it, before it
   *  runs: the loop's own. `undefined` for a walk that owns no steps — the
   *  task's that collects them. */
  readonly list: StepList | undefined;
}

/** The place of a loop's condition among the executions a step starts: before
 *  its tasks, which take their places in the loop's body from 0. */
const CONDITION_PLACE = -1;

/**
 * The steps an execution of a loop runs, listed as it runs them and named by
 * the execution's plan pointer, which roots the list for gc until the
 * execution ends.
 *
 * @remarks
 * A step is listed before it runs, and each execution of it — its condition's,
 * each of its tasks' — before that runs, so nothing of a loop runs that the
 * list does not name. A step the cache holds ran under an earlier execution,
 * whose own list or age keeps it: it is listed with the list's next write —
 * before the next execution starts, when its object fills, or as the loop
 * ends — so a walk over cached steps writes once an object, not once a step.
 *
 * The list is a chain of `$steps` objects of at most `LOOP_STEPS_PER_OBJECT`
 * steps each: the last is written again as it grows, and the ones before it
 * stand. The steps it holds follow from the loop's inputs alone.
 */
class StepList {
  /** The steps of the chain's last object, and the index of the first. */
  private steps: string[] = [];
  private from = 0;
  /** The object before the last; `null` for the first. */
  private previous: string | null = null;
  /** What the last step has started, by its place in the loop's body. */
  private readonly started = new Map<number, LoopStepStart>();
  /** The chain's last object as written; `null` for a list of no step. */
  private head: string | null = null;
  /** Whether the list has grown since it was written. */
  private grown = false;
  /** The writes of it, one at a time. */
  private writing: Promise<void> = Promise.resolve();
  /** Whether the plan pointer names it. */
  private rooted = false;

  constructor(
    private readonly storage: StorageBackend,
    private readonly repo: string,
    private readonly taskHash: string,
    private readonly inputs: string,
  ) {}

  /** The chain's last object: what the loop's `success` names; `null` for a
   *  loop that ran no step. */
  get named(): string | null {
    return this.head;
  }

  /** Lists a step that runs, before anything of it does. */
  async begin(step: string): Promise<void> {
    await this.add(step);
    return this.write();
  }

  /** Lists a step the cache holds, which runs nothing: it is written with the
   *  list's next write. */
  async found(step: string): Promise<void> {
    await this.add(step);
    this.grown = true;
  }

  /** Writes what the list holds that no write has covered. */
  flush(): Promise<void> {
    return this.grown ? this.write() : this.writing;
  }

  /** Adds a step after the last, in a new object when the last is full. */
  private async add(step: string): Promise<void> {
    if (this.steps.length === LOOP_STEPS_PER_OBJECT) {
      // The last object is full: written, it stands, and a new one names it
      await this.flush();
      this.previous = this.head;
      this.from += this.steps.length;
      this.steps = [];
    }
    this.steps.push(step);
    this.started.clear();
  }

  /** Lists an execution of the step in flight, before it runs. */
  starting(place: number, start: LoopStepStart): Promise<void> {
    this.started.set(place, start);
    return this.write();
  }

  /** Takes the last step listed off the list: the one its condition ended the
   *  loop before. The list takes no step after it. */
  async retract(): Promise<void> {
    this.steps.pop();
    this.started.clear();
    if (this.steps.length > 0) return this.write();
    // It was the first of its object: the list ends at the object before
    await this.writing;
    this.grown = false;
    this.head = this.previous;
    await this.storage.refs.executionPlanWrite(this.repo, this.taskHash, this.inputs, this.head);
    this.rooted = this.head !== null;
  }

  /** Lets the plan pointer go, once the execution's end is recorded. */
  async release(): Promise<void> {
    await this.writing;
    if (!this.rooted) return;
    await this.storage.refs.executionPlanWrite(this.repo, this.taskHash, this.inputs, null);
    this.rooted = false;
  }

  /** Writes the chain's last object and points the plan pointer at it, after
   *  the writes before it: one write covers everything listed before it
   *  starts, so executions that start together are written once. */
  private write(): Promise<void> {
    this.grown = true;
    const written = this.writing.then(async () => {
      if (!this.grown) return;
      this.grown = false;
      try {
        const head = await this.storage.objects.write(this.repo, encodeLoopSteps({
          kind: LOOP_STEPS_KIND,
          task: this.taskHash,
          inputs: this.inputs,
          from: BigInt(this.from),
          steps: [...this.steps],
          started: [...this.started].sort(([a], [b]) => a - b).map(([, start]) => start),
          previous: this.previous === null ? none : some(this.previous),
        }));
        await this.storage.refs.executionPlanWrite(this.repo, this.taskHash, this.inputs, head);
        this.head = head;
        this.rooted = true;
      } catch (err) {
        // What it held is still to write
        this.grown = true;
        throw err;
      }
    });
    // A write that failed fails what waited on it, and the next is tried
    this.writing = written.catch(() => {});
    return written;
  }
}

/** The steps a loop may run: its items, each stored as an object of its own,
 *  or the most steps its bound allows. */
interface StepsPlan {
  /** Each step's item, in order; `null` for a loop that runs up to a bound. */
  readonly items: readonly string[] | null;
  /** The most steps it runs. */
  readonly most: bigint;
}

/**
 * Reads the steps a loop may run: the items of the collection it runs over,
 * each stored as an object of its own, or its bound.
 *
 * @throws {Error} When the collection or the bound cannot be read, the bound
 *   is negative, or either is more than {@link MAX_LOOP_STEPS}.
 * @throws The signal's reason, once it has aborted.
 */
async function planSteps(walk: Walk): Promise<StepsPlan> {
  const { storage, repo, task, loop, inputHashes, signal } = walk;
  if (loop.over.type === 'some') {
    const at = Number(loop.over.value);
    const { items } = await collectionItems(storage, repo, inputHashes[at]!, {
      what: 'the collection the loop runs over',
      limit: { max: MAX_LOOP_STEPS, advice: 'run its items in fewer, longer steps, or split the work over them with e3.forEach' },
      ...(signal !== undefined && { signal }),
    });
    const path = task.inputs[at]!.path;
    if (!walk.quiet) walk.log(`loop steps=${items.length} over=${path.length === 0 ? `input-${at + 1}` : pathToString(path)}\n`);
    return { items, most: BigInt(items.length) };
  }
  // A loop's body runs over a collection or up to a bound (`loopDefect`)
  const most = decodeBeast2For(IntegerType)(await readDatasetWhole(storage, repo, inputHashes[Number((loop.max as { value: bigint }).value)]!));
  if (most < 0n) throw new Error(`the most steps the loop runs is ${most}, which is no number of steps`);
  if (most > BigInt(MAX_LOOP_STEPS)) {
    throw new Error(`the most steps the loop runs is ${most}, exceeding the limit of ${MAX_LOOP_STEPS} — bound it at fewer, longer steps`);
  }
  if (!walk.quiet) walk.log(`loop steps<=${most}\n`);
  return { items: null, most };
}

/** What a step task is run under: its name after the loop's, the loop's
 *  scope, and its units' progress with its name on each. `pure` says the task
 *  is the loop's condition, which any stock runtime may run. */
function stepTaskOptions(walk: Walk, name: string, pure = false): StepTaskOptions {
  const { onProgress } = walk;
  return {
    taskName: `${walk.name}.${name}`,
    loopScope: walk.scope,
    force: walk.force,
    ...(onProgress !== undefined && { onPartitionProgress: (progress: PartitionProgress) => onProgress({ ...progress, task: name }) }),
    ...(pure && { anyRuntime: true }),
  };
}

/** A step task's line in the log of the execution that walks. */
function taskLine(step: string, stepTask: LoopStepTask, result: ExecutionResult): string {
  const { state, peak } = settledAs(result);
  return `task ${step} ${stepTask.name} ${state} task=${stepTask.task} inputs=${result.inputsHash} execution=${result.executionId} duration=${result.duration}${peak}\n`;
}

/**
 * Runs the tasks of one step, each as soon as the tasks it reads have
 * succeeded, and waits for every one it started: none runs on once the step
 * has ended.
 *
 * @param walk - The walk
 * @param step - The step, as a log line names it: `3/96`
 * @param given - The hash an input of a task is given: by where it comes
 *   from, and the outputs of the step's tasks so far
 * @returns Each task's execution, `null` for one that never ran: a task it
 *   reads did not succeed, or the run was aborted
 * @throws The error of the first task whose executor threw.
 */
async function runStepTasks(
  walk: Walk,
  step: string,
  given: (source: LoopSource, outputs: readonly (string | null)[]) => string,
): Promise<(ExecutionResult | null)[]> {
  const { tasks } = walk.loop;
  const runs: Promise<ExecutionResult | null>[] = [];
  for (const [place, stepTask] of tasks.entries()) {
    const reads = stepTask.inputs.flatMap((source) => (source.type === 'task' ? [Number(source.value)] : []));
    // Each runs before this one, so its run is listed already
    const before = reads.map((at) => runs[at]!);
    runs.push((async () => {
      const outputs: (string | null)[] = tasks.map(() => null);
      for (const [at, result] of (await Promise.all(before)).entries()) {
        if (result === null || result.state !== 'success' || result.outputHash === null) return null;
        outputs[reads[at]!] = result.outputHash;
      }
      if (walk.signal?.aborted) return null;
      const inputs = stepTask.inputs.map((source) => given(source, outputs));
      // Listed before it runs: what it writes is found from the loop at once
      await walk.list?.starting(place, { task: stepTask.task, inputs: inputsHash(inputs) });
      const result = await walk.run(stepTask.task, inputs, stepTaskOptions(walk, stepTask.name));
      walk.log(taskLine(step, stepTask, result));
      return result;
    })());
  }
  const settled = await Promise.allSettled(runs);
  const thrown = settled.find((each) => each.status === 'rejected');
  if (thrown !== undefined) throw (thrown as PromiseRejectedResult).reason;
  return settled.map((each) => (each as PromiseFulfilledResult<ExecutionResult | null>).value);
}

/**
 * Walks a loop's steps, in order: each found in the execution cache by what it
 * read, or run and recorded there.
 *
 * @param walk - The loop, its inputs, and how its tasks run
 * @param plan - The steps it may run ({@link planSteps})
 * @param each - Hears each step as it is found or has run, in order
 * @returns How the walk ended
 * @throws The error of the first step task whose executor threw, or of a
 *   store that cannot be read or written.
 */
async function walkSteps(walk: Walk, plan: StepsPlan, each: (step: WalkedStep) => void): Promise<WalkEnd> {
  const { storage, repo, loop, inputHashes, signal } = walk;
  const { items, most } = plan;
  const tasks = loop.tasks;
  const condition = loop.condition.type === 'some' ? loop.condition.value : null;
  // What a step is found by covers what its tasks and its condition read, so
  // a step the cache holds is one whose condition held
  const reading = condition === null ? tasks : [condition, ...tasks];
  const indexed = reading.some((stepTask) => stepTask.inputs.some((source) => source.type === 'index'));
  // The loop inputs they read, each once, by position
  const outside = [...new Set(reading.flatMap((stepTask) => stepTask.inputs.flatMap((source) => (source.type === 'input' ? [Number(source.value)] : []))))]
    .sort((a, b) => a - b);
  const encodeIndex = encodeBeast2For(IntegerType);
  const readBoolean = decodeBeast2For(BooleanType);
  // No more than the limit (`planSteps`)
  const total = Number(most);
  const shown = items === null ? `<=${most}` : `${most}`;

  let state = inputHashes[Number(loop.state)]!;
  let completed = 0;
  let peakBytes: number | undefined;
  const peak = (): { peakBytes?: number } => (peakBytes === undefined ? {} : { peakBytes });
  const tally = (result: ExecutionResult): void => {
    if (result.peakBytes !== undefined) peakBytes = Math.max(peakBytes ?? 0, result.peakBytes);
  };
  /** The walk's end with no step left to run: a loop that ran none leaves the
   *  state it was given, as the dataset a task reads of it — a record's rows,
   *  for a record. */
  const done = async (why: 'steps' | 'condition' | 'max', count: number): Promise<WalkEnd> => {
    if (count === 0) state = (await openDatasetObject(storage, repo, state)).hash;
    return { kind: 'done', state, why, count, ...peak() };
  };

  for (let k = 0; ; k++) {
    if (BigInt(k) >= most) return done(items === null ? 'max' : 'steps', k);
    if (signal?.aborted) return { kind: 'cancelled' };
    const item = items === null ? null : items[k]!;
    const index = indexed ? await storage.objects.write(repo, encodeIndex(BigInt(k))) : null;
    const from = state;
    const given = (source: LoopSource, outputs: readonly (string | null)[]): string => {
      switch (source.type) {
        case 'input': return inputHashes[Number(source.value)]!;
        case 'state': return from;
        // A loop's body reads an item only over a collection, and a task only
        // of those before it (`loopDefect`)
        case 'item': return item!;
        case 'index': return index!;
        case 'task': return outputs[Number(source.value)]!;
      }
    };
    const label = `${k + 1}/${shown}`;
    const stepInputs = [STEP_UNIT, from, ...(item === null ? [] : [item]), ...(index === null ? [] : [index]), ...outside.map((at) => inputHashes[at]!)];
    const stepHash = inputsHash(stepInputs);
    const started = Date.now();

    let left: { readonly state: string; readonly part: string | null; readonly execution: string } | null = null;
    if (!walk.force) {
      const hit = await probeExecutionCache(storage, repo, walk.loopHash, stepHash, walk.alive);
      if (hit !== null && hit.outputHash !== null) {
        try {
          const step = decodeLoopStep(await storage.objects.read(repo, hit.outputHash));
          left = { state: step.state, part: step.part.type === 'some' ? step.part.value : null, execution: hit.executionId };
        } catch {
          // Gone, or no step's: the step runs again.
        }
      }
    }
    const cached = left !== null;
    // A step that runs is listed before anything of it does; one the cache
    // holds, with the list's next write
    if (cached) await walk.list?.found(stepHash);
    else await walk.list?.begin(stepHash);

    // A step the cache does not hold runs when its condition holds
    const executions: LoopStepExecution[] = [];
    if (left === null && condition !== null) {
      const inputs = condition.inputs.map((source) => given(source, []));
      await walk.list?.starting(CONDITION_PLACE, { task: condition.task, inputs: inputsHash(inputs) });
      const result = await walk.run(condition.task, inputs, stepTaskOptions(walk, condition.name, true));
      tally(result);
      walk.log(taskLine(label, condition, result));
      if (result.cancelled || signal?.aborted) return { kind: 'cancelled' };
      if (result.state !== 'success' || result.outputHash === null) return { kind: 'stopped', step: k, task: condition.name, result, ...peak() };
      if (!readBoolean(await readDatasetWhole(storage, repo, result.outputHash))) {
        // The step never ran: the list ends at the one before it
        await walk.list?.retract();
        return done('condition', k);
      }
      executions.push({ task: condition.task, inputs: result.inputsHash, execution: result.executionId });
    }

    walk.onProgress?.({ phase: 'step', index: k, total, completed, state: 'started' });
    if (left === null) {
      const results = await runStepTasks(walk, label, given);
      for (const result of results) if (result !== null) tally(result);
      const cancelled = signal?.aborted === true || results.some((result) => result?.cancelled === true);
      const failed = results.findIndex((result) => result !== null && (result.state !== 'success' || result.outputHash === null));
      if (!cancelled && failed >= 0) {
        walk.log(`step ${label} failed inputs=${stepHash} task=${tasks[failed]!.name} duration=${Date.now() - started}\n`);
        return { kind: 'stopped', step: k, task: tasks[failed]!.name, result: results[failed]!, ...peak() };
      }
      // A task that never ran is one the abort stopped, or one that read it
      if (cancelled || results.some((result) => result === null)) {
        walk.log(`step ${label} cancelled inputs=${stepHash} duration=${Date.now() - started}\n`);
        return { kind: 'cancelled' };
      }
      const ran = results as ExecutionResult[];
      const next = ran[Number(loop.next)]!.outputHash!;
      const part = loop.part.type === 'some' ? ran[Number(loop.part.value)]!.outputHash! : null;
      for (const [at, stepTask] of tasks.entries()) executions.push({ task: stepTask.task, inputs: ran[at]!.inputsHash, execution: ran[at]!.executionId });
      // What the step left, and the executions it ran: the step unit's
      // output, which its record roots for gc
      const stepObject = await storage.objects.write(repo, encodeLoopStep({
        kind: LOOP_STEP_KIND,
        state: next,
        part: part === null ? none : some(part),
        executions,
      }));
      const execution = uuidv7();
      const stepPeak = ran.reduce<number | undefined>((most, result) => (result.peakBytes === undefined ? most : Math.max(most ?? 0, result.peakBytes)), undefined);
      await storage.refs.executionWrite(repo, walk.loopHash, stepHash, execution, variant('success', {
        executionId: execution,
        inputHashes: stepInputs,
        outputHash: stepObject,
        startedAt: new Date(started),
        completedAt: new Date(),
        peakBytes: stepPeak === undefined ? none : some(BigInt(stepPeak)),
        plan: none,
        unit: true,
      }));
      left = { state: next, part, execution };
    }

    const duration = Date.now() - started;
    if (!(walk.quiet && cached)) {
      walk.log(`step ${label} ${cached ? 'cached' : 'completed'} inputs=${stepHash} execution=${left.execution} state=${left.state} duration=${duration}\n`);
    }
    completed++;
    walk.onProgress?.({ phase: 'step', index: k, total, completed, state: 'completed', cached, duration });
    each({ index: k, inputs: stepHash, state: left.state, part: left.part });
    state = left.state;
  }
}

/** The log of an execution that walks a loop's steps: its lines appended one
 *  at a time, in order, and waited for before the execution's end is
 *  recorded. */
function walkLog(attempt: ExecutionAttempt): { readonly log: (line: string) => void; readonly idle: () => Promise<void> } {
  const appender = attempt.log('stdout');
  return { log: (line) => { void appender.push(line); }, idle: () => appender.idle() };
}

/**
 * Records how an execution whose walk stopped short ended: `cancelled` for a
 * run that was aborted; handed back, when the task that stopped it was — the
 * execution `interrupted`, so a run takes it up again, and no failure of its
 * own; or the failure of the step task that stopped it, naming the step and
 * the task.
 *
 * @param attempt - The execution that walked
 * @param owner - The owner it is recorded under
 * @param end - How its walk ended
 * @returns The execution's result
 */
async function recordStopped(
  attempt: ExecutionAttempt,
  owner: ExecutionOwner | null,
  end: Exclude<WalkEnd, { kind: 'done' }>,
): Promise<ExecutionResult> {
  if (end.kind === 'cancelled') return attempt.recordStopped('cancelled', CANCELLED);
  const { result, peakBytes } = end;
  const where = `Step ${end.step + 1}, task '${end.task}'`;
  const reason = result.handedBack;
  if (reason !== undefined) {
    return attempt.recordHandedBack(
      `interrupted: task '${end.task}' of step ${end.step + 1} was handed back (${reason}), and a run takes the loop up again`,
      reason,
      (owner ?? NO_OWNER).pid,
    );
  }
  if (result.state === 'failed') {
    return attempt.recordFailed(result.exitCode, `${where} failed (exit code ${result.exitCode})${result.error ? `: ${result.error}` : ''}`, peakBytes);
  }
  // A task reaching here in the success state wrote no output: an executor's
  // broken promise, named for what it is
  return attempt.recordError(`${where} ${result.state === 'success' ? 'reported success without writing an output' : `errored: ${result.error}`}`);
}

/**
 * Executes a loop: runs its steps in order, each reading the state the step
 * before it left, and records the result under the loop's own
 * `(taskHash, inputsHash)` identity.
 *
 * @remarks
 * A runner calls it after its cache probe and task decode, with a `run` that
 * executes a task as the runner does. The loop's execution is recorded
 * `running` while its steps run, under the driver's owner, so a run that dies
 * here is found interrupted; a run taken up again finds every step that
 * finished in the cache, and the tasks that finished of the step that did
 * not. An aborted run is recorded `cancelled`; a step task that fails fails
 * the loop, naming the step and the task. Its log names each step and each
 * task it ran, with its execution.
 *
 * The loop ends when it runs out of items, when its condition answers `false`,
 * or at its bound — each a success, whose output is the state the last step
 * left, or the state it was given when it ran none. Its `success` names the
 * list of its steps (`$steps`).
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param taskHash - Hash of the loop's task object
 * @param task - The task, which {@link isLoopTask}
 * @param inputHashes - The loop's input hashes
 * @param ids - The loop's execution identity
 * @param options - Execution options: the run's signal, progress callback and
 *   `force`, which runs every step and every task of it again
 * @param run - Runs one task of a step
 * @param driver - The owner of the loop's execution, and the judgement of
 *   whether a step recorded running can still finish
 * @returns The loop's execution result
 * @throws The error of the first step task whose executor threw, or of a
 *   store that could not be read or written, once the loop's execution is
 *   recorded `error`.
 */
export async function executeLoopTask(
  storage: StorageBackend,
  repo: string,
  taskHash: string,
  task: TaskObject,
  inputHashes: string[],
  ids: ExecutionIds,
  options: ExecuteOptions,
  run: StepTaskExecutor,
  driver: LoopDriver,
): Promise<ExecutionResult> {
  const attempt = new ExecutionAttempt(storage, repo, taskHash, inputHashes, ids, false);
  if (task.body.type !== 'loop') return attempt.recordError(`a ${task.body.type} task is no loop`);
  const loop = task.body.value;
  if (inputHashes.length !== task.inputs.length) {
    return attempt.recordError(`the loop reads ${task.inputs.length} inputs, and ${inputHashes.length} were given`);
  }
  const defect = loopDefect(task, loop);
  if (defect !== null) return attempt.recordError(`The loop's task object cannot be run: ${defect}`);

  // The loop's execution is recorded `running` while its steps run, under the
  // owner its driver names: the owner first, so a run that dies between the
  // two writes leaves no `running` record.
  const startedAt = new Date(ids.startTime);
  await attempt.recordOwner(driver.owner, startedAt);
  await attempt.recordRunning(driver.owner ?? NO_OWNER, startedAt);
  const { log, idle } = walkLog(attempt);
  const ended = new AbortController();
  // The steps it runs, listed as it runs them and named by its plan pointer
  const list = new StepList(storage, repo, taskHash, ids.inHash);
  const walk: Walk = {
    storage, repo, loopHash: taskHash, task, loop, inputHashes,
    name: loopNameOf(task, options.taskName),
    signal: options.signal,
    force: options.force === true,
    quiet: false,
    run,
    alive: driver.executionAlive,
    // Each step reads what the step before it wrote
    scope: { id: uuidv7(), feeds: true, ended: ended.signal },
    log,
    onProgress: options.onPartitionProgress,
    list,
  };
  try {
    let plan: StepsPlan;
    try {
      plan = await planSteps(walk);
    } catch (err) {
      await idle();
      if (options.signal?.aborted) return await attempt.recordStopped('cancelled', CANCELLED);
      return await attempt.recordError(`Failed to read the loop's steps: ${messageOf(err)}`);
    }
    let ran = 0;
    let end: WalkEnd;
    try {
      end = await walkSteps(walk, plan, () => { ran++; });
    } catch (err) {
      await idle();
      try {
        await attempt.recordError(`Step ${ran + 1} could not run: ${messageOf(err)}`);
        await list.release();
      } catch {
        // The record cannot be written either: the step's own error stands.
      }
      throw err;
    }
    if (end.kind !== 'done') {
      await idle();
      const result = await recordStopped(attempt, driver.owner, end);
      // A loop handed back is taken up again: its list stays named
      if (result.handedBack === undefined) await list.release();
      return result;
    }
    if (end.why !== 'steps') log(`loop ended at step ${end.count}: ${end.why === 'condition' ? 'condition false' : 'max reached'}\n`);
    await idle();
    // Its success names the list of the steps it ran, by which gc keeps them
    // from then on, and its plan pointer is let go
    await list.flush();
    const result = await attempt.recordSuccess(end.state, end.peakBytes, undefined, list.named ?? undefined);
    await list.release();
    return result;
  } finally {
    // However the loop ends, its scope ends with it
    ended.abort();
  }
}

/**
 * The parts of the steps a loop's own execution ran, in step order, read from
 * what it left: the list its `success` names, and each step's record.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param loopHash - The loop's task object's hash
 * @param loopInputs - The loop's input hashes
 * @param left - The state the loop left, which its latest execution must
 *   have: the output the collect task was given
 * @returns Each step's part; or `null` when the cache does not hold the
 *   loop's run over these inputs with that output, or one of its steps
 */
async function recordedParts(storage: StorageBackend, repo: string, loopHash: string, loopInputs: string[], left: string): Promise<string[] | null> {
  const record = await storage.refs.executionGetLatest(repo, loopHash, inputsHash(loopInputs));
  if (record?.type !== 'success' || record.value.outputHash !== left) return null;
  // The chain, from its last object back to its first
  const chunks: string[][] = [];
  for (let next = record.value.plan.type === 'some' ? record.value.plan.value : null; next !== null;) {
    let list;
    try {
      list = decodeLoopSteps(await storage.objects.read(repo, next));
    } catch {
      return null;
    }
    chunks.push(list.steps);
    next = list.previous.type === 'some' ? list.previous.value : null;
  }
  const steps = chunks.reverse().flat();
  const parts: (string | null)[] = steps.map(() => null);
  await eachAtMost(steps.map((_, at) => at), OBJECT_CONCURRENCY, async (at) => {
    const unit = await storage.refs.executionGetLatest(repo, loopHash, steps[at]!);
    if (unit?.type !== 'success') return;
    try {
      const step = decodeLoopStep(await storage.objects.read(repo, unit.value.outputHash));
      if (step.part.type === 'some') parts[at] = step.part.value;
    } catch {
      // Gone, or no step's: the steps are walked instead.
    }
  });
  return parts.every((part) => part !== null) ? parts as string[] : null;
}

/**
 * Executes the task that collects what a loop's steps added: reads the steps
 * the loop's own execution listed, and each one's part, and assembles the
 * parts by the task's output kind, through the engine.
 *
 * @remarks
 * Its inputs are the loop's, then the loop's output, so it runs once the loop
 * has, and reads what that execution left. When the cache no longer holds the
 * loop's run, or one of its steps, it walks the loop's steps instead, each
 * found in the cache by what it read or run again as the loop would run it.
 * The walk it makes must end in the state the loop left, which it was given:
 * one that does not has a step task that is no function of its inputs, and is
 * refused. A step task that fails, an abort, and a task handed back end it as
 * they end a loop.
 *
 * The parts are then a split task's to assemble (`SplitTask.open`): an
 * array's concatenated through the store's door, a set's or a dict's merged
 * over key ranges, a fold's combined — `merge` units of this task, cached and
 * taken up again by their `$plan` as any split task's are. No step yields the
 * empty collection, or the fold's `zero`. Forcing it assembles again, and runs
 * no step again.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param taskHash - Hash of the collect task's object
 * @param task - The task, which {@link isCollectTask}
 * @param inputHashes - Its input hashes: the loop's, then the loop's output
 * @param ids - Its execution identity
 * @param options - Execution options: the run's signal, progress callback and
 *   `force`
 * @param run - Runs one task of a step, for a step the cache no longer holds
 * @param execute - Runs one merge unit on a cache miss
 * @param driver - The pool's width, the owner of its execution, and the
 *   judgement of whether a unit recorded running can still finish
 * @returns Its execution result
 * @throws {RangeError} When the width is not a positive integer.
 * @throws The error of a step task or a unit whose executor threw, once its
 *   execution is recorded `error`.
 */
export async function executeCollectTask(
  storage: StorageBackend,
  repo: string,
  taskHash: string,
  task: TaskObject,
  inputHashes: string[],
  ids: ExecutionIds,
  options: ExecuteOptions,
  run: StepTaskExecutor,
  execute: UnitExecutor,
  driver: SplitTaskDriver,
): Promise<ExecutionResult> {
  const attempt = new ExecutionAttempt(storage, repo, taskHash, inputHashes, ids, false);
  if (task.body.type !== 'collect') return attempt.recordError(`a ${task.body.type} task collects no loop's steps`);
  const loopHash = task.body.value.loop;
  let loopTask: TaskObject;
  try {
    loopTask = decodeTaskObject(await storage.objects.read(repo, loopHash));
  } catch (err) {
    return attempt.recordError(`Failed to read the task object of the loop it collects: ${messageOf(err)}`);
  }
  if (loopTask.body.type !== 'loop') return attempt.recordError(`it collects the steps of a loop, and task ${loopHash} is a ${loopTask.body.type} task`);
  const loop = loopTask.body.value;
  if (inputHashes.length !== loopTask.inputs.length + 1) {
    return attempt.recordError(`it reads its loop's ${loopTask.inputs.length} inputs and the loop's output, and ${inputHashes.length} inputs were given`);
  }
  const defect = loopDefect(loopTask, loop);
  if (defect !== null) return attempt.recordError(`The task object of the loop it collects cannot be run: ${defect}`);
  if (loop.part.type === 'none') return attempt.recordError('the loop it collects returns no output from its steps');

  // What the loop's own execution left, when the cache holds it: its list of
  // steps, and each step's part
  const left = inputHashes[inputHashes.length - 1]!;
  const loopInputs = inputHashes.slice(0, loopTask.inputs.length);
  let recorded: string[] | null;
  try {
    recorded = await recordedParts(storage, repo, loopHash, loopInputs, left);
  } catch (err) {
    return attempt.recordError(`Failed to read the steps the loop ran: ${messageOf(err)}`);
  }
  if (recorded !== null) return executeSplitTask(storage, repo, taskHash, task, inputHashes, ids, options, execute, driver, recorded);

  const { log, idle } = walkLog(attempt);
  const ended = new AbortController();
  const walk: Walk = {
    storage, repo, loopHash, task: loopTask, loop,
    inputHashes: loopInputs,
    name: loopNameOf(loopTask, undefined),
    signal: options.signal,
    // Forcing it assembles again: the steps are the loop's to run again
    force: false,
    quiet: true,
    run,
    alive: driver.executionAlive,
    scope: { id: uuidv7(), feeds: true, ended: ended.signal },
    log,
    // Its progress is its merges': a step it finds in the cache is no work
    onProgress: undefined,
    // The steps are the loop's: it lists none
    list: undefined,
  };
  const parts: string[] = [];
  try {
    let plan: StepsPlan;
    try {
      plan = await planSteps(walk);
    } catch (err) {
      await idle();
      if (options.signal?.aborted) return await attempt.recordStopped('cancelled', CANCELLED);
      return await attempt.recordError(`Failed to read the loop's steps: ${messageOf(err)}`);
    }
    let end: WalkEnd;
    try {
      // A loop that collects an output has a part of every step (`loopDefect`)
      end = await walkSteps(walk, plan, (step) => { parts.push(step.part!); });
    } catch (err) {
      await idle();
      try {
        await attempt.recordError(`Step ${parts.length + 1} could not run: ${messageOf(err)}`);
      } catch {
        // The record cannot be written either: the step's own error stands.
      }
      throw err;
    }
    await idle();
    if (end.kind !== 'done') return await recordStopped(attempt, driver.owner, end);
    if (end.state !== left) {
      return await attempt.recordError(
        `the loop's steps, walked again, leave the state ${end.state}, and the loop left ${left}: ` +
        'a task of its step is no function of its inputs, so what its steps added cannot be collected',
      );
    }
  } finally {
    ended.abort();
  }
  return executeSplitTask(storage, repo, taskHash, task, inputHashes, ids, options, execute, driver, parts);
}
