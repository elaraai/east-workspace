/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Loops for e3 packages — `e3.for` and `e3.while`.
 *
 * A loop is a task whose body is a small dataflow, run once per step, each
 * step reading the state the step before it left. `e3.for` runs a step per
 * item of a collection that is only known when the loop runs; `e3.while` runs
 * steps while a condition over the state holds, up to a bound. They mirror
 * East's `$.for` and `$.while`, as `e3.forEach` mirrors `forEach`: `forEach` is
 * independent items in any order, and `for` is ordered, with state carried.
 *
 * The body is called once, where the loop is declared. It is handed datasets
 * that stand for the step — its state, its item, its index — and defines
 * ordinary tasks over them (`e3.task`, `e3.streamTask` with `e3.partition` or
 * `e3.forEach`, `e3.customTask`), then returns the dataset that is the next
 * state and, when the loop collects one, the step's output. A task it defines
 * that reads nothing of the step is no part of it: it is an ordinary task of
 * the package, and runs once.
 */

import type { ArrayType, BlockBuilder, DictType, EastType, ExprType, SetType, SubtypeExprOrValue } from '@elaraai/east';
import { BooleanType, East, IntegerType, printType, variant } from '@elaraai/east';
import { pathToString } from '@elaraai/e3-types';
import type {
  DatasetDef, InputDef, LoopBodyDef, LoopDef, LoopSourceDef, LoopStepTaskDef, OutputDef, StepDatasetDef, StreamInputDef, TaskDef,
} from './types.js';
import { collectDeps, createOutputDataset, createTaskTree, task, type ForEachItemType } from './task.js';
import { expandedInputs, inputDataset, inputName } from './index-input.js';
import { checkPure, sameEastType } from './record-guards.js';
import { DEFAULT_RECORD_RUNNER, DEFAULT_RUNNER, type Runner } from './runner.js';

/** A collection a loop runs a step per item of. */
type StepCollection = ArrayType<EastType> | SetType<EastType> | DictType<EastType, EastType>;

/** The name a loop's condition is a task of its step by: no task a body
 *  defines may take a name that begins as it does. */
const CONDITION_TASK = '$condition';

/** Why a loop's condition may be neither async nor reach a platform function:
 *  the steps a loop runs must follow from its inputs alone. `e3.while` checks
 *  the condition as it is declared, and `e3.export` again once the functions
 *  it imports are embedded in it. */
export const CONDITION_PURITY = {
  async: 'an async function implies platform IO, and the steps a loop runs must follow from its state alone, whenever and wherever it runs.',
  platform: 'a condition is a function of the state and the step\'s index alone, so a platform call would make the number of steps depend on where and when the loop ran.',
};

/**
 * What a body of {@link for_} is handed: the datasets that stand for the step.
 *
 * @typeParam S - The East type of the state
 * @typeParam Over - The East type of the collection the loop runs over
 */
export interface ForStep<S extends EastType, Over extends StepCollection> {
  /** The state the step runs from: the loop's `state` for the first step, and
   *  for each step after, what the step before returned as its `state`. */
  readonly state: StepDatasetDef<S>;
  /** The step's item: an Array's element, a Set's key, or a Dict's
   *  `{ key, value }` entry — `e3.forEach`'s rule, and its order. */
  readonly item: StepDatasetDef<ForEachItemType<Over>>;
  /** The step's index, from 0. */
  readonly index: StepDatasetDef<IntegerType>;
}

/**
 * What a body of {@link while_} is handed: the datasets that stand for the
 * step.
 *
 * @typeParam S - The East type of the state
 */
export interface WhileStep<S extends EastType> {
  /** The state the step runs from: the loop's `state` for the first step, and
   *  for each step after, what the step before returned as its `state`. */
  readonly state: StepDatasetDef<S>;
  /** The step's index, from 0. */
  readonly index: StepDatasetDef<IntegerType>;
}

/**
 * What a loop's body returns: the dataset that is the next state, and, for a
 * loop given an output kind, the dataset that is the step's output.
 *
 * @typeParam S - The East type of the state
 * @typeParam O - The loop's output kind, or `undefined` for none
 */
export type LoopStepResult<S extends EastType, O extends OutputDef | undefined> = O extends OutputDef
  ? { readonly state: DatasetDef<S>; readonly output: DatasetDef<O['type']> }
  : { readonly state: DatasetDef<S> };

/**
 * The declaration half of {@link for_}; the body comes last.
 *
 * @typeParam Over - The East type of the collection the loop runs over
 * @typeParam S - The East type of the state
 * @typeParam O - The output kind, or `undefined` for none
 */
export interface ForSpec<Over extends StepCollection, S extends EastType, O extends OutputDef | undefined = undefined> {
  /** The collection whose items are the steps, read when the loop starts: an
   *  input, a record, or a task's output. */
  readonly over: DatasetDef<Over>;
  /** The state the first step runs from. */
  readonly state: DatasetDef<S>;
  /** What the steps' outputs are collected into — `e3.output.array`, `set`,
   *  `dict` or `fold` — combined in step order as a stream task's pieces are.
   *  Omitted, the loop collects none, and its body returns no `output`. */
  readonly output?: O;
  /** The runner the collected output's merges run on; defaults to
   *  {@link DEFAULT_RUNNER}. A stock runtime. */
  readonly runner?: Runner;
}

/**
 * The declaration half of {@link while_}; the body comes last.
 *
 * @typeParam S - The East type of the state
 * @typeParam O - The output kind, or `undefined` for none
 */
export interface WhileSpec<S extends EastType, O extends OutputDef | undefined = undefined> {
  /** The state the first step runs from. */
  readonly state: DatasetDef<S>;
  /** Whether a step runs, from the state it would run from and its index:
   *  checked before every step, the first too, and `false` ends the loop. A
   *  pure, synchronous East function. */
  readonly condition: ($: BlockBuilder<BooleanType>, state: ExprType<S>, index: ExprType<IntegerType>) => SubtypeExprOrValue<BooleanType> | void;
  /** The most steps the loop runs, read when it starts: an Integer dataset.
   *  Reaching it ends the loop as its condition does. */
  readonly max: DatasetDef<IntegerType>;
  /** What the steps' outputs are collected into, as {@link ForSpec.output}. */
  readonly output?: O;
  /** The runner the collected output's merges run on, as {@link ForSpec.runner}. */
  readonly runner?: Runner;
}

/** A dataset that stands for one of a step's values. */
function stepDataset<T extends EastType>(loop: string, slot: 'state' | 'item' | 'index', type: T): StepDatasetDef<T> {
  return {
    kind: 'dataset',
    name: slot,
    path: [variant('field', 'tasks'), variant('field', loop), variant('field', 'step'), variant('field', slot)],
    type,
    writable: false,
    deps: new Set(),
    step: { loop, slot },
  };
}

/** The step a dataset stands for a value of, when it does. */
function stepOf(dataset: DatasetDef): StepDatasetDef['step'] | undefined {
  return (dataset as Partial<StepDatasetDef>).step;
}

/** The task whose output a dataset is, when it is one's. */
function producerOf(dataset: DatasetDef): TaskDef | undefined {
  for (const dep of dataset.deps) {
    if (dep.kind === 'task' && dep.output === dataset) return dep;
  }
  return undefined;
}

/** What names an input among a loop's own: a dataset's path, or an index's
 *  record's with the index's name. */
function inputKey(input: InputDef): string {
  return input.kind === 'index' ? `${pathToString(input.record.path)}#${input.index.name}` : pathToString(input.path);
}

/** What a loop is built from, once its body has been called. */
interface LoopParts {
  /** `e3.for` or `e3.while`, as a refusal names it. */
  readonly what: string;
  readonly name: string;
  readonly state: DatasetDef;
  readonly over: DatasetDef | null;
  readonly max: DatasetDef | null;
  /** The datasets the body was handed: this loop's step's, and no other's. */
  readonly step: ReadonlySet<DatasetDef>;
  readonly condition: TaskDef | null;
  readonly output: OutputDef | undefined;
  readonly runner: Runner | undefined;
  /** What the body returned. */
  readonly result: unknown;
}

/**
 * Builds a loop from its declaration and what its body returned: finds the
 * step's tasks by walking back from the returned datasets, works out where
 * each task's inputs come from, and defines the loop's task and, when it
 * collects an output, the task that collects it.
 *
 * @throws {Error} For every refusal `e3.for` and `e3.while` document, naming
 *   the loop
 */
function buildLoop(parts: LoopParts): LoopDef {
  const { what, name } = parts;
  const where = `${what} '${name}'`;
  if (typeof name !== 'string' || name === '') throw new Error(`${what}: a loop is named, as a task is`);

  // What the body returned: the next state, and the step's output
  const result = parts.result as { readonly state?: unknown; readonly output?: unknown } | null | undefined;
  const isDataset = (value: unknown): value is DatasetDef =>
    typeof value === 'object' && value !== null && (value as { readonly kind?: unknown }).kind === 'dataset';
  if (typeof result !== 'object' || result === null || !isDataset(result.state)) {
    throw new Error(`${where}: its body returns the dataset that is the next state — return { state: <a task's output> }`);
  }
  const nextState = result.state;
  if (!sameEastType(nextState.type, parts.state.type)) {
    throw new Error(
      `${where}: the state its body returns is ${printType(nextState.type)}, and the state it was given, '${parts.state.name}', is ` +
      `${printType(parts.state.type)} — the next step is given what this one returns, so they are one type`
    );
  }
  const outputKind = parts.output;
  if (outputKind !== undefined && !['array', 'set', 'dict', 'fold'].includes(outputKind.kind)) {
    throw new Error(`${where}: output is an output kind — e3.output.array, set, dict or fold`);
  }
  let stepOutput: DatasetDef | null = null;
  if (outputKind === undefined) {
    if (result.output !== undefined) {
      throw new Error(`${where}: its body returns an output, and the loop names no output kind to collect it into — give it output: e3.output.array, set, dict or fold`);
    }
  } else {
    if (!isDataset(result.output)) {
      throw new Error(`${where}: it collects an output, so its body returns the step's — return { state, output: <a task's output> }`);
    }
    stepOutput = result.output;
    if (!sameEastType(stepOutput.type, outputKind.type as EastType)) {
      throw new Error(
        `${where}: the output its body returns is ${printType(stepOutput.type)}, and its output kind collects ${printType(outputKind.type as EastType)} — ` +
        `each step returns a part of that type, and the parts combine as the kind says`
      );
    }
  }
  if (parts.runner?.runtime === 'custom') {
    throw new Error(`${where}: the custom runtime runs only a program that returns its output, and a collected output's parts are merged — use a stock runtime (east-node, east-py, east-c)`);
  }

  // Whether a dataset is one of this loop's step's — one its body was handed,
  // whatever another loop is named — and whether a task reads anything of the
  // step: itself, or through a task that does.
  const ownStep = (dataset: DatasetDef, reader: string): StepDatasetDef['step'] | undefined => {
    const step = stepOf(dataset);
    if (step !== undefined && !parts.step.has(dataset)) {
      const other = step.loop === name ? `another loop named '${name}'` : `loop '${step.loop}'`;
      throw new Error(`${where}: ${reader} reads the step's ${step.slot} of ${other} — a step's datasets are read inside the body they were handed to`);
    }
    return step;
  };
  const reads = new Map<TaskDef, boolean>();
  const readsStep = (def: TaskDef): boolean => {
    const known = reads.get(def);
    if (known !== undefined) return known;
    reads.set(def, false);
    let answer = false;
    for (const input of def.inputs) {
      const dataset = inputDataset(input);
      if (ownStep(dataset, `task '${def.name}'`) !== undefined) answer = true;
      const producer = producerOf(dataset);
      if (producer !== undefined && readsStep(producer)) answer = true;
    }
    reads.set(def, answer);
    return answer;
  };

  // The step's tasks, each after the tasks it reads: those the returned
  // datasets are made by, and those they read, back to the step's own datasets
  // and to what reads nothing of the step.
  const tasks: TaskDef[] = [];
  const placed = new Set<TaskDef>();
  const place = (def: TaskDef): void => {
    if (placed.has(def)) return;
    placed.add(def);
    for (const input of def.inputs) {
      const producer = producerOf(inputDataset(input));
      if (producer !== undefined && readsStep(producer)) place(producer);
    }
    tasks.push(def);
  };
  const stepTaskOf = (dataset: DatasetDef, as: string): TaskDef => {
    if (ownStep(dataset, `its ${as}`) !== undefined) {
      throw new Error(
        as === 'state'
          ? `${where}: the state its body returns is the state the step was given, so nothing is carried from step to step — return a task's output, or run the items with e3.forEach`
          : `${where}: the output its body returns is the step's own ${stepOf(dataset)!.slot}, which no task made — return a task's output`
      );
    }
    const producer = producerOf(dataset);
    if (producer === undefined || !readsStep(producer)) {
      throw new Error(
        `${where}: the ${as} its body returns, '${dataset.name}', reads nothing of the step` +
        (as === 'state' ? ', so every step would return it and the loop would not move' : ', so every step would add the same part') +
        ` — return the output of a task that reads step.state${parts.over === null ? '' : ', step.item'} or step.index`
      );
    }
    place(producer);
    return producer;
  };
  const nextTask = stepTaskOf(nextState, 'state');
  const partTask = stepOutput === null ? null : stepTaskOf(stepOutput, 'output');

  const names = new Set<string>();
  for (const def of tasks) {
    if (def.body.kind === 'loop' || def.body.kind === 'collect') {
      throw new Error(`${where}: its step holds the loop '${def.name}' — a loop inside a step is not supported: run the inner loop's steps inside one task, or make its state part of this loop's`);
    }
    if (def.role.type !== 'data') {
      throw new Error(`${where}: its step holds the ui task '${def.name}' — a step's tasks are data tasks: read the loop's state or its output in a ui task outside it`);
    }
    if (def.name.includes('.') || def.name.startsWith('$')) {
      throw new Error(`${where}: its step task '${def.name}' is named with ${def.name.includes('.') ? 'a \'.\'' : 'a leading \'$\''} — a step task is named '${name}.<task>', so its own name holds neither`);
    }
    if (names.has(def.name)) {
      throw new Error(`${where}: two tasks of its step are named '${def.name}' — a step's tasks are named apart, as a package's are`);
    }
    names.add(def.name);
  }

  // The loop's own inputs: the first state, the collection or the bound, and
  // every dataset or index a step task reads from outside the step, each once.
  const loopInputs: InputDef[] = [];
  const held = new Set<string>();
  const hold = (input: InputDef): void => {
    const key = inputKey(input);
    if (held.has(key)) return;
    held.add(key);
    loopInputs.push(input);
  };
  hold(parts.state);
  if (parts.over !== null) hold(parts.over);
  if (parts.max !== null) hold(parts.max);
  const outside = (input: StreamInputDef): InputDef | null => {
    const dataset = inputDataset(input);
    if (stepOf(dataset) !== undefined) return null;
    const producer = producerOf(dataset);
    if (producer !== undefined && placed.has(producer)) return null;
    return input.kind === 'index' ? input : dataset;
  };
  for (const def of tasks) {
    for (const input of def.inputs) {
      const outer = outside(input);
      if (outer !== null) hold(outer);
    }
  }

  // Where each input of a step task comes from, by the positions a task object
  // lists the loop's inputs at: an index of a composite record is one input
  // for each of its sources.
  const expanded = expandedInputs(loopInputs);
  const positionOf = (key: string, source: string | null): number => {
    const at = expanded.findIndex((each) => each.kind === 'index'
      ? inputKey(each.input) === key && each.source === source
      : each.kind === 'dataset' && pathToString(each.dataset.path) === key && source === null);
    if (at < 0) throw new Error(`${where}: an input of its step is no input of the loop (${key})`);
    return at;
  };
  const sourcesOf = (def: TaskDef): LoopSourceDef[] => expandedInputs(def.inputs).map((each): LoopSourceDef => {
    if (each.kind === 'index') return { kind: 'input', at: positionOf(inputKey(each.input), each.source) };
    const dataset = each.kind === 'dataset' ? each.dataset : each.input.dataset;
    const step = stepOf(dataset);
    if (step !== undefined) return { kind: step.slot };
    const producer = producerOf(dataset);
    if (producer !== undefined && placed.has(producer)) return { kind: 'task', at: tasks.indexOf(producer) };
    return { kind: 'input', at: positionOf(pathToString(dataset.path), null) };
  });
  const stepTasks: LoopStepTaskDef[] = tasks.map((def) => ({ name: def.name, task: def, inputs: sourcesOf(def) }));

  const body: LoopBodyDef = {
    state: positionOf(pathToString(parts.state.path), null),
    over: parts.over === null ? null : positionOf(pathToString(parts.over.path), null),
    max: parts.max === null ? null : positionOf(pathToString(parts.max.path), null),
    condition: parts.condition === null ? null : { name: CONDITION_TASK, task: parts.condition, inputs: sourcesOf(parts.condition) },
    tasks: stepTasks,
    next: tasks.indexOf(nextTask),
    part: partTask === null ? null : tasks.indexOf(partTask),
  };

  // The loop's task: its output is the state the last step left
  const loopTree = createTaskTree(name);
  const state = createOutputDataset(name, loopTree, parts.state.type);
  const loopTask: TaskDef = {
    kind: 'task',
    name,
    body: { kind: 'loop', loop: body },
    inputs: loopInputs,
    output: state,
    role: variant('data', null),
    deps: collectDeps(loopTree, state, loopInputs.map(inputDataset)),
  };
  state.deps.add(loopTask);

  if (outputKind === undefined) {
    return { kind: 'loop', name, state, output: undefined, task: loopTask, collect: undefined };
  }

  // The task that collects what the steps added: it reads what the loop
  // reads, and the loop's state, so it runs once the loop has
  const collectName = `${name}_output`;
  const collectTree = createTaskTree(collectName);
  const output = createOutputDataset(collectName, collectTree, outputKind.type as EastType);
  const collectInputs: InputDef[] = [...loopInputs, state];
  const collect: TaskDef = {
    kind: 'task',
    name: collectName,
    body: { kind: 'collect', loop: loopTask },
    inputs: collectInputs,
    output,
    outputKind,
    role: variant('data', null),
    deps: collectDeps(collectTree, output, collectInputs.map(inputDataset)),
    runner: parts.runner ?? DEFAULT_RUNNER,
  };
  output.deps.add(collect);
  return { kind: 'loop', name, state, output, task: loopTask, collect };
}

/** Refuses what is no dataset where a loop's declaration takes one. */
function checkDataset(where: string, field: string, value: unknown): asserts value is DatasetDef {
  const given = value as { readonly kind?: unknown } | null | undefined;
  if (typeof given !== 'object' || given === null || given.kind !== 'dataset') {
    throw new Error(
      `${where}: ${field} is a dataset — an input, a record, or a task's output` +
      (given !== null && typeof given === 'object' && (given.kind === 'partition' || given.kind === 'forEach' || given.kind === 'index')
        ? `, and was given ${given.kind === 'index' ? 'an e3.index' : `e3.${String(given.kind)}`}: pass the dataset itself` : '')
    );
  }
}

/**
 * Defines a loop that runs a step per item of a collection, in order, each
 * step reading the state the step before it left.
 *
 * The collection is a dataset — an input, a record, or a task's output — read
 * when the loop starts, so the steps are known only then. The body is called
 * once, here, with datasets that stand for the step: `step.state`, the state
 * the step runs from; `step.item`, its item of the collection (an Array's
 * element, a Set's key, or a Dict's `{ key, value }` entry, in `e3.forEach`'s
 * order); and `step.index`, from 0. It defines ordinary tasks over them, and
 * returns the dataset that is the next state and, for a loop given an output
 * kind, the dataset that is the step's output.
 *
 * A step's tasks are ordinary tasks, each cached on its own inputs, and a
 * stream task among them splits its work with `e3.partition` or `e3.forEach`
 * as it does anywhere. A step is cached too, on the state it runs from, its
 * item and what its tasks read from outside the step: a longer collection
 * runs only the new steps, and a changed item runs from its step on. A task
 * the body defines that reads nothing of the step is no part of it: it runs
 * once, as any task does, and every step reads its output.
 *
 * The loop is a task named `name`, whose output is the state the last step
 * left (`.state`). Given an output kind, it has a second task,
 * `${name}_output`, whose output is every step's, combined by the kind in
 * step order (`.output`). Each step task is named `${name}.<task>` in logs
 * and wherever a task is named.
 *
 * The author's contract: each step task is a pure function of its inputs, so
 * two steps given equal inputs are one execution. A task that must differ by
 * step reads `step.index`.
 *
 * @typeParam Over - The East type of the collection the loop runs over
 * @typeParam S - The East type of the state
 * @typeParam O - The output kind, or `undefined` for none
 * @param name - The loop's name: its task's
 * @param spec - The collection, the first state, and the output kind
 * @param body - Defines the step's tasks from the step's datasets, and returns
 *   the next state and the step's output
 * @returns The loop: its `state` and, given an output kind, its `output`
 * @throws {Error} When `over` is no collection dataset or `state` no dataset;
 *   when the state the body returns is not the type of the state given, is the
 *   state given, or reads nothing of the step; when an output is returned
 *   without an output kind, an output kind is given and none returned, or the
 *   output is not the kind's type; when two step tasks share a name, or one is
 *   named with a `.` or a leading `$`; when the step holds a loop or a ui task;
 *   or the runner is the `custom` runtime — each naming the loop.
 *
 * @example
 * ```ts
 * const deliveries = e3.input('deliveries', ArrayType(DeliveryType));
 * const opening = e3.input('opening_stock', StockType);
 *
 * const stock = e3.for('stock', { over: deliveries, state: opening }, (step) => {
 *   const received = e3.task('received', [step.state, step.item], receive);
 *   return { state: received.output };
 * });
 *
 * stock.state; // the stock after the last delivery
 * ```
 *
 * @example
 * ```ts
 * // Each shift, every candidate run is scored in parallel, and the runs
 * // picked are collected by shift and line.
 * const plan = e3.for('plan', {
 *   over: shifts,
 *   state: opening,
 *   output: e3.output.dict(RunKeyType, RunType),
 * }, (step) => {
 *   const candidates = e3.task('candidates', [step.state, step.item, lines], candidatesFn);
 *   const scored = e3.streamTask('scored', {
 *     inputs: [e3.forEach(candidates.output), step.state],
 *     output: e3.output.dict(StringType, FloatType),
 *   }, ($, candidate, held, emit) => { $(emit(candidate.key, score(candidate.value, held))); });
 *   const runs = e3.task('runs', [scored.output, step.item], pickRuns);
 *   const left = e3.task('left', [step.state, runs.output], applyRuns);
 *   return { state: left.output, output: runs.output };
 * });
 * ```
 */
export function for_<Over extends StepCollection, S extends EastType, O extends OutputDef | undefined = undefined>(
  name: string,
  spec: ForSpec<Over, S, O>,
  body: (step: ForStep<S, Over>) => LoopStepResult<S, O>,
): LoopDef<S, O extends OutputDef ? O['type'] : undefined> {
  const where = `e3.for '${name}'`;
  checkDataset(where, 'over', spec.over);
  checkDataset(where, 'state', spec.state);
  const over = spec.over.type as EastType;
  if (over.type !== 'Array' && over.type !== 'Set' && over.type !== 'Dict') {
    throw new Error(`${where}: it runs a step per item of '${inputName(spec.over)}', which must be a collection (Array, Set or Dict), got ${over.type}`);
  }
  const itemType = expandedInputs([{ kind: 'forEach', dataset: spec.over }])[0]!.type;
  const step = {
    state: stepDataset(name, 'state', spec.state.type),
    item: stepDataset(name, 'item', itemType),
    index: stepDataset(name, 'index', IntegerType),
  };
  const result = body(step as unknown as ForStep<S, Over>);
  return buildLoop({
    what: 'e3.for', name, state: spec.state, over: spec.over, max: null, step: new Set<DatasetDef>(Object.values(step)), condition: null,
    output: spec.output, runner: spec.runner, result,
  }) as LoopDef<S, O extends OutputDef ? O['type'] : undefined>;
}

/**
 * Defines a loop that runs steps while a condition over the state holds, up
 * to a bound, each step reading the state the step before it left.
 *
 * `condition` is checked before every step, the first too, with the state the
 * step would run from and its index: `false` ends the loop with that state.
 * `max` is an Integer dataset, read when the loop starts: the loop runs at
 * most that many steps, and reaching it ends the loop as the condition does.
 * The body is called once, here, with `step.state` and `step.index`, as
 * {@link for_}'s is, and returns the next state and, for a loop given an
 * output kind, the step's output.
 *
 * Everything else is as for {@link for_}: the step's tasks, how a step is
 * cached, the loop's two tasks and their names.
 *
 * @typeParam S - The East type of the state
 * @typeParam O - The output kind, or `undefined` for none
 * @param name - The loop's name: its task's
 * @param spec - The first state, the condition, the bound, and the output kind
 * @param body - Defines the step's tasks from the step's datasets, and returns
 *   the next state and the step's output
 * @returns The loop: its `state` and, given an output kind, its `output`
 * @throws {Error} When `state` is no dataset or `max` no Integer dataset; when
 *   the condition is async or calls a platform function; and as {@link for_}
 *   refuses a body's results and a step's tasks — each naming the loop.
 *
 * @example
 * ```ts
 * const maxRounds = e3.input('max_rounds', IntegerType, variant('value', 200n));
 *
 * const balance = e3.while('balance', {
 *   state: initial,
 *   condition: ($, solution, _round) => solution.residual.greater(1e-6),
 *   max: maxRounds,
 * }, (step) => {
 *   const improved = e3.task('improved', [step.state, demand], improve);
 *   return { state: improved.output };
 * });
 * ```
 */
export function while_<S extends EastType, O extends OutputDef | undefined = undefined>(
  name: string,
  spec: WhileSpec<S, O>,
  body: (step: WhileStep<S>) => LoopStepResult<S, O>,
): LoopDef<S, O extends OutputDef ? O['type'] : undefined> {
  const where = `e3.while '${name}'`;
  checkDataset(where, 'state', spec.state);
  checkDataset(where, 'max', spec.max);
  if (!sameEastType(spec.max.type, IntegerType)) {
    throw new Error(`${where}: max is the most steps it runs, an Integer dataset, and '${inputName(spec.max)}' is ${printType(spec.max.type)}`);
  }
  if (typeof spec.condition !== 'function') {
    throw new Error(`${where}: condition says whether a step runs, from the state and the step's index — ($, state, index) => Boolean`);
  }
  const step = {
    state: stepDataset(name, 'state', spec.state.type),
    index: stepDataset(name, 'index', IntegerType),
  };
  const conditionFn = East.function([spec.state.type, IntegerType], BooleanType, spec.condition);
  checkPure(`${where}: its condition`, conditionFn, CONDITION_PURITY);
  const condition = task(CONDITION_TASK, [step.state, step.index], conditionFn, { runner: DEFAULT_RECORD_RUNNER });
  const result = body(step as WhileStep<S>);
  return buildLoop({
    what: 'e3.while', name, state: spec.state, over: null, max: spec.max, step: new Set<DatasetDef>(Object.values(step)), condition,
    output: spec.output, runner: spec.runner, result,
  }) as LoopDef<S, O extends OutputDef ? O['type'] : undefined>;
}
