/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The default runner's contract suite over the local runner, which runs a
 * program that names no runner on e3's own east-c; and that east-c is what it
 * starts, with its standard library, reading its inputs lazily.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { variant } from '@elaraai/east';
import { STANDARD_PLATFORM_BY_RUNNER } from '@elaraai/e3-types';
import { defaultRunnerTests } from '../contract/index.js';
import { LocalStorage } from '../storage/local/index.js';
import { createTestRepo, removeTestRepo } from '../test-helpers.js';
import { LocalTaskRunner } from './LocalTaskRunner.js';
import { LOCAL_DEFAULT_RUNNER, localRunnerOf } from './units.js';

describe('the local runner', () => {
  defaultRunnerTests(async (t) => {
    const repo = createTestRepo();
    t.after(() => removeTestRepo(repo));
    return { runner: new LocalTaskRunner(repo), storage: new LocalStorage(), repo };
  });

  it('runs it on east-c with east-c-std, each input opened lazily, and says so', () => {
    assert.deepEqual(localRunnerOf(variant('default', null)),
      variant('east_c', { platforms: [STANDARD_PLATFORM_BY_RUNNER.east_c], decode: variant('lazy', null) }));
    assert.deepEqual(new LocalTaskRunner('unused').defaultRunner, { runtime: 'east-c', platforms: ['east-c-std'] });
    assert.equal(new LocalTaskRunner('unused').defaultRunner, LOCAL_DEFAULT_RUNNER, 'as every runner that starts one on a machine does');
  });

  it('leaves a runner its author named as it is', () => {
    for (const runner of [
      variant('east_node', { platforms: [], decode: variant('whole', null) }),
      variant('custom', { command: ['solve'] }),
    ] as const) assert.equal(localRunnerOf(runner), runner);
  });
});
