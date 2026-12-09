/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What a loop's execution writes as it runs (`e3.for`, `e3.while`).
 *
 * A loop runs a step at a time. Each step is a unit of the loop's task, cached
 * on the state it runs from, its item and the loop inputs its tasks read, and
 * its output is a {@link LoopStepType} object: the state it left, what it adds
 * to the collected output, and the executions of its tasks. So a step that ran
 * before is found by one probe, whichever execution of the loop asks.
 *
 * A loop's execution lists the steps it runs as a chain of
 * {@link LoopStepsType} objects, each step named before it runs, and each task
 * of the step in flight before it runs. While the loop runs, its execution's
 * plan pointer names the list, as a split task's names its stage's plan; its
 * `success` names it once it has ended. So the garbage collector finds every
 * step of a loop, in flight or ended, and with each the executions of its
 * tasks, however long the loop runs.
 *
 * A loop over a collection gives each step an item, an object of its own that
 * nothing else names. While the loop runs, the last object of the list names
 * them all, from before the first step, as a chain of {@link LoopItemsType}
 * objects, and the index object of the step in flight, so neither is
 * collected under a step that has yet to read it. The list a `success` names
 * is the steps alone.
 *
 * Each names other objects, so each carries a `kind` tag the garbage
 * collector dispatches on.
 *
 * @packageDocumentation
 */

import { ArrayType, IntegerType, OptionType, StringType, StructType, decodeBeast2For, encodeBeast2For, type ValueTypeOf } from '@elaraai/east';

/** The kind tag every step result carries. */
export const LOOP_STEP_KIND = '$step';

/** An execution of a step's task, as a step's result names it. */
export const LoopStepExecutionType = StructType({
  /** The task object's hash. */
  task: StringType,
  /** The execution's combined inputs hash. */
  inputs: StringType,
  /** The attempt the step used: the one that ran, or the one the cache
   *  served. */
  execution: StringType,
});
export type LoopStepExecutionType = typeof LoopStepExecutionType;
export type LoopStepExecution = ValueTypeOf<typeof LoopStepExecutionType>;

/**
 * What one step of a loop left: the output of a step unit.
 *
 * @example
 * ```ts
 * import { none } from '@elaraai/east';
 *
 * const step: LoopStep = {
 *   kind: LOOP_STEP_KIND,
 *   state: '9c01de…',
 *   part: none,
 *   executions: [{ task: '5e7a3b…', inputs: 'a1b2c3…', execution: '0190f0a2-…' }],
 * };
 * ```
 */
export const LoopStepType = StructType({
  /** Always {@link LOOP_STEP_KIND}. */
  kind: StringType,
  /** The state the step left, which the next step runs from. */
  state: StringType,
  /** What the step adds to the collected output; `none` when its loop
   *  collects none. */
  part: OptionType(StringType),
  /** The executions the step ran, its condition's first when the loop has
   *  one, then its tasks' in the order the loop lists them. */
  executions: ArrayType(LoopStepExecutionType),
});
export type LoopStepType = typeof LoopStepType;
export type LoopStep = ValueTypeOf<typeof LoopStepType>;

/** Encodes a {@link LoopStepType} object for the object store. */
export const encodeLoopStep: (step: LoopStep) => Uint8Array = encodeBeast2For(LoopStepType);

const decodeLoopStepValue = decodeBeast2For(LoopStepType);

/**
 * Decodes a step's result.
 *
 * @param data - the stored bytes
 * @returns the step's result
 * @throws {Error} When the bytes are not a step's result, or carry another
 *   kind tag.
 */
export function decodeLoopStep(data: Uint8Array): LoopStep {
  const step = decodeLoopStepValue(data);
  if (step.kind !== LOOP_STEP_KIND) {
    throw new Error(`the object is not a loop step: its kind is '${step.kind}', not '${LOOP_STEP_KIND}'`);
  }
  return step;
}

/** The kind tag every list of a loop's items carries. */
export const LOOP_ITEMS_KIND = '$items';

/** The most items one {@link LoopItemsType} object lists: a longer
 *  collection's are a chain of them, written once as the loop starts. */
export const LOOP_ITEMS_PER_OBJECT = 4096;

/**
 * Items a loop runs a step over, in step order: each the object a step's
 * tasks read as `step.item`, which the loop stored as it started and nothing
 * else names.
 *
 * @example
 * ```ts
 * import { none } from '@elaraai/east';
 *
 * const items: LoopItems = {
 *   kind: LOOP_ITEMS_KIND,
 *   items: ['a1b2…', 'c3d4…'],
 *   previous: none,
 * };
 * ```
 */
export const LoopItemsType = StructType({
  /** Always {@link LOOP_ITEMS_KIND}. */
  kind: StringType,
  /** Each item's object, in step order. At most
   *  {@link LOOP_ITEMS_PER_OBJECT}. */
  items: ArrayType(StringType),
  /** The items before these; `none` for the first. */
  previous: OptionType(StringType),
});
export type LoopItemsType = typeof LoopItemsType;
export type LoopItems = ValueTypeOf<typeof LoopItemsType>;

/** Encodes a {@link LoopItemsType} object for the object store. */
export const encodeLoopItems: (items: LoopItems) => Uint8Array = encodeBeast2For(LoopItemsType);

const decodeLoopItemsValue = decodeBeast2For(LoopItemsType);

/**
 * Decodes a list of a loop's items.
 *
 * @param data - The stored bytes
 * @returns The list
 * @throws {Error} When the bytes are not a list of a loop's items, or carry
 *   another kind tag.
 */
export function decodeLoopItems(data: Uint8Array): LoopItems {
  const items = decodeLoopItemsValue(data);
  if (items.kind !== LOOP_ITEMS_KIND) {
    throw new Error(`the object is not a list of a loop's items: its kind is '${items.kind}', not '${LOOP_ITEMS_KIND}'`);
  }
  return items;
}

/** The kind tag every list of a loop's steps carries. */
export const LOOP_STEPS_KIND = '$steps';

/** The most steps one {@link LoopStepsType} object lists: a longer loop's are
 *  a chain of them. The last of the chain is written again as each step and
 *  each task of it starts, so the number bounds what a step writes of it. */
export const LOOP_STEPS_PER_OBJECT = 128;

/** An execution a step in flight has started: a task of the step, or the
 *  loop's condition, over the inputs it was given. */
export const LoopStepStartType = StructType({
  /** The task object's hash. */
  task: StringType,
  /** The execution's combined inputs hash. */
  inputs: StringType,
});
export type LoopStepStartType = typeof LoopStepStartType;
export type LoopStepStart = ValueTypeOf<typeof LoopStepStartType>;

/**
 * Steps of an execution of a loop, in order: what its plan pointer names
 * while it runs, and its `success` once it has ended, so every step is found
 * from the loop.
 *
 * @example
 * ```ts
 * import { none, some } from '@elaraai/east';
 *
 * const steps: LoopSteps = {
 *   kind: LOOP_STEPS_KIND,
 *   task: '5e7a3b…',
 *   inputs: '9c01de…',
 *   items: some('0d4e8f…'),
 *   from: 0n,
 *   steps: ['a1b2…', 'c3d4…'],
 *   started: [{ task: '7f3c9a…', inputs: 'e5f6…' }],
 *   index: none,
 *   previous: none,
 * };
 * ```
 */
export const LoopStepsType = StructType({
  /** Always {@link LOOP_STEPS_KIND}. */
  kind: StringType,
  /** The loop's task object's hash, which each step is a unit of. */
  task: StringType,
  /** The loop's inputs hash: the execution the steps belong to. */
  inputs: StringType,
  /** The items the loop runs over, every step's: the last
   *  {@link LoopItemsType} object of their list, which the chain's last
   *  object names while the execution runs. `none` for a loop over no
   *  collection or an empty one, in an object another follows, and in the
   *  list a `success` names. */
  items: OptionType(StringType),
  /** The index of the first step listed, from 0. */
  from: IntegerType,
  /** Each step's combined inputs hash, in order: with `task`, its identity in
   *  the execution cache. At most {@link LOOP_STEPS_PER_OBJECT}. A step is
   *  listed before it runs. */
  steps: ArrayType(StringType),
  /** The executions the step in flight has started, each named before it
   *  runs, in the order the loop lists its tasks, its condition's first: what
   *  keeps a task that has finished while the step is still in flight. A step
   *  the cache served started none, and there are none in an object another
   *  follows, nor in the list a `success` names. */
  started: ArrayType(LoopStepStartType),
  /** The object the step in flight reads as its index, which the loop stored
   *  as the step began and nothing else names; `none` when neither its
   *  condition nor a task of it reads the index, for a step the cache served,
   *  in an object another follows, and in the list a `success` names. */
  index: OptionType(StringType),
  /** The steps before these; `none` for the first. */
  previous: OptionType(StringType),
});
export type LoopStepsType = typeof LoopStepsType;
export type LoopSteps = ValueTypeOf<typeof LoopStepsType>;

/** Encodes a {@link LoopStepsType} object for the object store. */
export const encodeLoopSteps: (steps: LoopSteps) => Uint8Array = encodeBeast2For(LoopStepsType);

const decodeLoopStepsValue = decodeBeast2For(LoopStepsType);

/**
 * Decodes a list of a loop's steps.
 *
 * @param data - the stored bytes
 * @returns the list
 * @throws {Error} When the bytes are not a list of a loop's steps, or carry
 *   another kind tag.
 */
export function decodeLoopSteps(data: Uint8Array): LoopSteps {
  const steps = decodeLoopStepsValue(data);
  if (steps.kind !== LOOP_STEPS_KIND) {
    throw new Error(`the object is not a list of a loop's steps: its kind is '${steps.kind}', not '${LOOP_STEPS_KIND}'`);
  }
  return steps;
}
