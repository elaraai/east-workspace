/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The edits and the loads release 1.0.147 made to its records, made again by
 * this build's programs on the runners the release did not run them on:
 * east-node, and east-py where it is installed (#2100). `record-edits-over-release.spec.ts`
 * makes them on east-c, and `record-edits-over-release.test-utils.ts` says how
 * each is held to the release's answer.
 */

import { describe } from 'node:test';
import { NEEDS_EAST_C, exportedSide, sideTests } from './record-edits-over-release.test-utils.js';
import { stockRunners } from './test-helpers.js';

const { runtimes } = stockRunners();

describe('the edits and the loads a released e3 made to its records, made again by this build on the other runners', {
  skip: runtimes.some(({ ws }) => ws === 'c') ? false : NEEDS_EAST_C,
}, () => {
  for (const runtime of runtimes.filter(({ ws }) => ws !== 'c')) sideTests(exportedSide(runtime));
});
