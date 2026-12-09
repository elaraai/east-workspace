/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What a loop's execution writes: a step's result and the list of an
 * execution's steps, each round trip and each refusal.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { IntegerType, encodeBeast2For, none, some } from '@elaraai/east';
import {
  LOOP_STEPS_KIND,
  LOOP_STEP_KIND,
  LoopStepType,
  LoopStepsType,
  decodeLoopStep,
  decodeLoopSteps,
  encodeLoopStep,
  encodeLoopSteps,
  type LoopStep,
  type LoopSteps,
} from './loop.js';

describe('LoopStepType', () => {
  const step: LoopStep = {
    kind: LOOP_STEP_KIND,
    state: 'a'.repeat(64),
    part: some('b'.repeat(64)),
    executions: [
      { task: 'c'.repeat(64), inputs: 'd'.repeat(64), execution: '0190f0a2-0000-7000-8000-000000000001' },
      { task: 'e'.repeat(64), inputs: 'f'.repeat(64), execution: '0190f0a2-0000-7000-8000-000000000002' },
    ],
  };

  it('round-trips a step that adds to the collected output, and one that adds nothing', () => {
    assert.deepEqual(decodeLoopStep(encodeLoopStep(step)), step);
    const bare: LoopStep = { ...step, part: none, executions: [] };
    assert.deepEqual(decodeLoopStep(encodeLoopStep(bare)), bare);
  });

  it('refuses an object of the step shape that carries another kind tag', () => {
    assert.throws(() => decodeLoopStep(encodeBeast2For(LoopStepType)({ ...step, kind: '$plan' })), /its kind is '\$plan', not '\$step'/);
  });

  it('throws for bytes of another shape', () => {
    assert.throws(() => decodeLoopStep(encodeBeast2For(IntegerType)(7n)));
  });
});

describe('LoopStepsType', () => {
  const steps: LoopSteps = {
    kind: LOOP_STEPS_KIND,
    task: 'a'.repeat(64),
    inputs: 'b'.repeat(64),
    from: 128n,
    steps: ['c'.repeat(64), 'd'.repeat(64)],
    started: [{ task: 'f'.repeat(64), inputs: '0'.repeat(64) }],
    previous: some('e'.repeat(64)),
  };

  it('round-trips the first of a loop\'s lists, and one that follows another', () => {
    assert.deepEqual(decodeLoopSteps(encodeLoopSteps(steps)), steps);
    const first: LoopSteps = { ...steps, from: 0n, steps: [], started: [], previous: none };
    assert.deepEqual(decodeLoopSteps(encodeLoopSteps(first)), first);
  });

  it('refuses an object of the list\'s shape that carries another kind tag', () => {
    assert.throws(() => decodeLoopSteps(encodeBeast2For(LoopStepsType)({ ...steps, kind: '$step' })), /its kind is '\$step', not '\$steps'/);
  });

  it('throws for bytes of another shape', () => {
    assert.throws(() => decodeLoopSteps(encodeBeast2For(IntegerType)(7n)));
  });
});
