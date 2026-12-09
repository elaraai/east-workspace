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
 * A loop's `success` names the steps its execution ran, as a chain of
 * {@link LoopStepsType} objects, so the garbage collector keeps them beside
 * it, and with each the executions of its tasks.
 *
 * Both name other objects, so each carries a `kind` tag the garbage collector
 * dispatches on.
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
  /** The executions of the step's tasks, in the order the loop lists the
   *  tasks, its condition's first when it has one. */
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

/** The kind tag every list of a loop's steps carries. */
export const LOOP_STEPS_KIND = '$steps';

/** The most steps one {@link LoopStepsType} object lists: a longer loop's are
 *  a chain of them. */
export const LOOP_STEPS_PER_OBJECT = 4096;

/**
 * Steps an execution of a loop ran, in order: what its `success` names, so
 * every step is found from its record.
 *
 * @example
 * ```ts
 * import { none } from '@elaraai/east';
 *
 * const steps: LoopSteps = {
 *   kind: LOOP_STEPS_KIND,
 *   task: '5e7a3b…',
 *   inputs: '9c01de…',
 *   from: 0n,
 *   steps: ['a1b2…', 'c3d4…'],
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
  /** The index of the first step listed, from 0. */
  from: IntegerType,
  /** Each step's combined inputs hash, in order: with `task`, its identity in
   *  the execution cache. At most {@link LOOP_STEPS_PER_OBJECT}. */
  steps: ArrayType(StringType),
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
