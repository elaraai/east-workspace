/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The edits and the loads release 1.0.147 made to its records, made again by
 * this build on east-c, which the release ran them on: over the package the
 * release exported, and over the same package exported by this build (#2100).
 * `record-edits-over-release-runners.spec.ts` makes them on the other runners,
 * and `record-edits-over-release.test-utils.ts` says how each is held to the
 * release's answer.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { NEEDS_EAST_C, RELEASED_SIDE, exportedSide, records, released, sideTests } from './record-edits-over-release.test-utils.js';
import { stockRunners } from './test-helpers.js';

const { runtimes } = stockRunners();

describe('the edits and the loads a released e3 made to its records, made again by this build', {
  skip: runtimes.some(({ ws }) => ws === 'c') ? false : NEEDS_EAST_C,
}, () => {
  it('has the release\'s answers to every write', () => {
    assert.deepEqual(Object.keys(released.answers), records);
    const outcomes = new Set(Object.values(released.answers).flatMap((answers) => Object.values(answers)).map((answer) => answer.split(' ')[0]));
    assert.deepEqual([...outcomes].sort(), ['committed', 'conflict', 'failed'], 'every way a write is answered');
  });

  sideTests(RELEASED_SIDE);
  for (const runtime of runtimes.filter(({ ws }) => ws === 'c')) sideTests(exportedSide(runtime));
});
